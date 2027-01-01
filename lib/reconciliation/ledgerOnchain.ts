// lib/reconciliation/ledgerOnchain.ts
//
// THE MISSING HALF OF RECONCILIATION.
//
// jobs/workers/reconciliation.worker.ts (and lib/ledger/engine.ts#
// reconcileOrg) only ever checks ONE thing: that each LedgerEntry's
// denormalized `balanceAfter` snapshot still equals the sum of that
// account's history. That catches a bug IN the ledger engine, but it is
// structurally incapable of catching the failure customers actually see:
// the ledger says you have money, the wallet does not.
//
// This module is the other half. It answers, for one org:
//
//   Σ ledger buckets  ==?  live Arc wallet balance
//
// which is the invariant README.md states explicitly ("SUM(ledger_accounts)
// == onchain_balance") and the one the old sweep claimed to check.
//
// It also gathers the context needed to explain a mismatch rather than
// just flagging a number:
//   - Unified Balance confirmed / pending
//   - plain balances on every other registered deposit-source chain
//   - whether the missing value exists somewhere we control (funds merely
//     outside the settlement chain) or is genuinely unaccounted for.
//
// Model C (see lib/transfers/fundUnifiedBalance.ts, sendUnified.ts,
// withdrawUnifiedBalance.ts): the ledger tracks the Arc plain balance
// only. Unified Balance and undeposited non-Arc balances sit OUTSIDE the
// ledger. So `drift` is deliberately ledgerTotal - arcPlain, NOT
// ledgerTotal - (arcPlain + UB + otherChains). The latter is reported as
// `totalControlled` purely as a diagnostic: if ledgerTotal <= totalControlled
// the money still exists somewhere Comparta controls, which is a very
// different incident from money that is simply gone.
//
// READ-ONLY. Nothing in this file writes to the ledger. Applying a
// correction lives in lib/reconciliation/repair.ts and always goes through
// the ledger engine as an append-only ADJUSTMENT entry.

import { createHash } from "node:crypto";
import { createPublicClient, http, parseAbi } from "viem";
import { prisma } from "@/lib/db/prisma";
import { getBalance } from "@/lib/ledger/engine";
import { getUsdcBalance, getUnifiedUsdcBalance } from "@/lib/circle/wallets";
import { toSmallestUnitRounded } from "@/lib/circle/amount";
import {
  DEPOSIT_SOURCE_SUPPORTED_CHAINS,
  PLAIN_ASSET_CHAINS,
} from "@/lib/circle/unifiedBalance";
import {
  EVM_ASSET_CHAIN_METADATA,
  getChainRpcUrl,
  getNetworkProfile,
  resolveAppNetwork,
} from "@/lib/config/network";
import type { Chain, LedgerAccountType } from "@/app/generated/prisma/client";

/** One micro-USDC of tolerance. Anything smaller is not a real discrepancy. */
export const DEFAULT_RECONCILIATION_TOLERANCE = 1n;

export interface BucketPosition {
  id: string;
  name: string;
  type: LedgerAccountType;
  archived: boolean;
  balance: bigint;
}

export interface ChainPlainPosition {
  chain: Chain;
  /** Null when the balance read failed for this chain. */
  balance: bigint | null;
  error?: string;
}

export type ReconciliationStatus =
  | "balanced"
  | "ledger_ahead"
  | "onchain_ahead"
  | "unavailable";

/**
 * Where a positive drift (ledger > Arc) actually is:
 *   - settlement:        no drift
 *   - outside_settlement: the value still exists in Unified Balance or on
 *                         another registered chain (totalControlled covers
 *                         the ledger). An accounting/classification issue,
 *                         not a loss.
 *   - missing:           even totalControlled cannot cover the ledger. Money
 *                         has left Comparta-controlled custody without a
 *                         ledger entry — the dangerous case.
 *   - unknown:           one or more reads failed, so this cannot be decided.
 */
export type FundsLocation =
  | "settlement"
  | "outside_settlement"
  | "missing"
  | "unknown";

export interface OrgReconciliation {
  orgId: string;
  walletId: string | null;
  walletAddress: string | null;
  settlementChain: Chain | null;
  /** Organization.defaultLedgerAccountId, the bucket a stray inbound is credited to. */
  defaultLedgerAccountId: string | null;
  /** Σ every LedgerAccount (archived included — their balance must be 0 anyway). */
  ledgerTotal: bigint;
  /** Σ non-archived buckets, which is what the wallet screen displays. */
  activeLedgerTotal: bigint;
  buckets: BucketPosition[];
  arcPlain: bigint | null;
  /** Where the Arc balance came from; "rpc" means Circle was unavailable. */
  arcBalanceSource: "circle" | "rpc" | null;
  unifiedConfirmed: bigint | null;
  unifiedPending: bigint | null;
  /** Per-chain slice of the Unified Balance snapshot (empty when the read failed). */
  unifiedByChain: { chain: Chain; confirmed: bigint; pending: bigint }[];
  otherChainPlain: ChainPlainPosition[];
  /** arcPlain + unifiedConfirmed + every other chain's plain balance. */
  totalControlled: bigint | null;
  /** ledgerTotal - arcPlain. Positive => the ledger overstates what is on Arc. */
  drift: bigint | null;
  tolerance: bigint;
  status: ReconciliationStatus;
  fundsLocation: FundsLocation;
  /** False if ANY read needed to decide `status` failed. Never repair on false. */
  complete: boolean;
  errors: string[];
  /** Stable digest of the exact observed state — used to reject stale repairs. */
  fingerprint: string;
  observedAt: string;
}

export interface ReadOrgReconciliationOptions {
  tolerance?: bigint;
  /** Include every chain in DEPOSIT_SOURCE_SUPPORTED_CHAINS, even if the
   *  wallet has no WalletChainRegistration for it. Default true. */
  includeAllDepositChains?: boolean;
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function fingerprintOf(input: {
  orgId: string;
  ledgerTotal: bigint;
  arcPlain: bigint | null;
  unifiedConfirmed: bigint | null;
  unifiedPending: bigint | null;
  other: { chain: Chain; balance: bigint | null }[];
  buckets: { id: string; balance: bigint }[];
}): string {
  const canonical = JSON.stringify({
    v: 1,
    orgId: input.orgId,
    ledgerTotal: input.ledgerTotal.toString(),
    arcPlain: input.arcPlain?.toString() ?? null,
    unifiedConfirmed: input.unifiedConfirmed?.toString() ?? null,
    unifiedPending: input.unifiedPending?.toString() ?? null,
    other: input.other.map((c) => [c.chain, c.balance?.toString() ?? null]),
    buckets: input.buckets.map((b) => [b.id, b.balance.toString()]),
  });
  return createHash("sha256").update(canonical).digest("hex").slice(0, 32);
}

/**
 * Reads the full, truthful position of one org: ledger vs live custody.
 *
 * Every external read is independently fault-tolerant: one failed chain
 * read does not blank the whole result, but it DOES set `complete = false`
 * so callers (especially repair) refuse to act on a partial picture.
 */
export async function readOrgReconciliation(
  orgId: string,
  options: ReadOrgReconciliationOptions = {}
): Promise<OrgReconciliation> {
  const tolerance = options.tolerance ?? DEFAULT_RECONCILIATION_TOLERANCE;
  const includeAll = options.includeAllDepositChains ?? true;
  const profile = getNetworkProfile(resolveAppNetwork());
  const settlementChain = profile.chain as Chain;

  const errors: string[] = [];

  const [accounts, wallet, org] = await Promise.all([
    prisma.ledgerAccount.findMany({
      where: { orgId },
      select: { id: true, name: true, type: true, archived: true },
      orderBy: [{ archived: "asc" }, { createdAt: "asc" }],
    }),
    prisma.wallet.findFirst({
      where: { orgId, chain: settlementChain },
      include: { chainRegistrations: true },
    }),
    prisma.organization.findUnique({
      where: { id: orgId },
      select: { defaultLedgerAccountId: true },
    }),
  ]);

  const buckets: BucketPosition[] = [];
  let ledgerTotal = 0n;
  let activeLedgerTotal = 0n;
  for (const account of accounts) {
    const balance = await getBalance(account.id);
    buckets.push({ ...account, balance });
    ledgerTotal += balance;
    if (!account.archived) activeLedgerTotal += balance;
  }

  let arcPlain: bigint | null = null;
  let arcBalanceSource: "circle" | "rpc" | null = null;
  let unifiedConfirmed: bigint | null = null;
  let unifiedPending: bigint | null = null;
  let unifiedByChain: { chain: Chain; confirmed: bigint; pending: bigint }[] = [];
  const otherChainPlain: ChainPlainPosition[] = [];

  if (!wallet) {
    errors.push("No wallet provisioned for the active settlement chain.");
  } else {
    // Circle is the preferred read (it is the custody source), but a Circle
    // outage or a local environment pointed at the wrong network must not
    // make reconciliation blind. USDC is a public ERC-20, so fall back to a
    // direct eth_call against the settlement chain's RPC.
    try {
      arcPlain = toBigIntAmount(await getUsdcBalance(wallet.circleWalletId));
      arcBalanceSource = "circle";
    } catch (circleErr) {
      try {
        arcPlain = await readUsdcBalanceViaRpc(wallet.arcAddress, settlementChain);
        arcBalanceSource = "rpc";
        console.warn(
          `[reconciliation] Circle read failed for wallet ${wallet.id}; ` +
            `using RPC fallback on ${profile.chain}. Cause: ${errMessage(circleErr)}`
        );
      } catch (rpcErr) {
        errors.push(
          `Arc balance read failed (Circle: ${errMessage(circleErr)}; ` +
            `RPC: ${errMessage(rpcErr)}).`
        );
      }
    }

    try {
      const ub = await getUnifiedUsdcBalance(wallet.arcAddress);
      unifiedConfirmed = ub.totalConfirmed;
      unifiedPending = ub.totalPending;
      unifiedByChain = ub.byChain;
    } catch (err) {
      errors.push(`Unified Balance read failed: ${errMessage(err)}`);
    }

    // Every other plain-balance chain: the Gateway deposit sources plus
    // plain-only asset chains (Monad). Circle reads balances per registered
    // wallet id; when a chain has no registration yet (or Circle errors) we
    // fall back to reading the USDC contract at the shared EVM address over
    // RPC, so a plain balance is never silently reported as unknown just
    // because derivation is pending.
    const plainReadChains: readonly Chain[] = [
      ...DEPOSIT_SOURCE_SUPPORTED_CHAINS,
      ...PLAIN_ASSET_CHAINS,
    ];
    const registrations = new Map(wallet.chainRegistrations.map((r) => [r.chain, r]));
    const chainsToCheck = includeAll
      ? plainReadChains.filter((c) => c !== settlementChain)
      : wallet.chainRegistrations
          .map((r) => r.chain)
          .filter((c) => c !== settlementChain);

    const otherChainPositions = await Promise.all(
      chainsToCheck.map(async (chain): Promise<ChainPlainPosition> => {
        const registration = registrations.get(chain);
        let circleError: unknown = null;

        if (registration) {
          try {
            const raw = await getUsdcBalance(registration.derivedCircleWalletId);
            return { chain, balance: toBigIntAmount(raw) };
          } catch (err) {
            circleError = err;
          }
        }

        try {
          const balance = await readUsdcBalanceViaRpc(wallet.arcAddress, chain);
          if (circleError) {
            console.warn(
              `[reconciliation] Circle read failed for wallet ${wallet.id} on ${chain}; ` +
                `using RPC fallback. Cause: ${errMessage(circleError)}`
            );
          }
          return { chain, balance };
        } catch (rpcErr) {
          return {
            chain,
            balance: null,
            error: circleError
              ? `Circle: ${errMessage(circleError)}; RPC: ${errMessage(rpcErr)}`
              : errMessage(rpcErr),
          };
        }
      })
    );
    otherChainPlain.push(...otherChainPositions);
  }

  // totalControlled is only meaningful when every component was read.
  const otherKnown = otherChainPlain.every((c) => c.balance !== null);
  const totalControlled =
    arcPlain !== null && unifiedConfirmed !== null && otherKnown
      ? arcPlain +
        unifiedConfirmed +
        otherChainPlain.reduce((sum, c) => sum + (c.balance ?? 0n), 0n)
      : null;

  // `complete` describes whether the PRIMARY comparison (ledger vs Arc) is
  // trustworthy. Unified Balance / other-chain failures degrade the
  // diagnostic `fundsLocation` but do not invalidate the primary drift.
  const primaryComplete = wallet !== null && arcPlain !== null;
  const diagnosticComplete =
    unifiedConfirmed !== null && otherKnown;

  let drift: bigint | null = null;
  let status: ReconciliationStatus = "unavailable";
  let fundsLocation: FundsLocation = "unknown";

  if (arcPlain !== null) {
    drift = ledgerTotal - arcPlain;
    if (drift >= -tolerance && drift <= tolerance) {
      status = "balanced";
      fundsLocation = "settlement";
    } else if (drift > 0n) {
      status = "ledger_ahead";
      if (!diagnosticComplete || totalControlled === null) {
        fundsLocation = "unknown";
      } else if (ledgerTotal <= totalControlled) {
        fundsLocation = "outside_settlement";
      } else {
        fundsLocation = "missing";
      }
    } else {
      status = "onchain_ahead";
      fundsLocation = "outside_settlement"; // money on-chain, not yet booked
    }
  }

  const fingerprint = fingerprintOf({
    orgId,
    ledgerTotal,
    arcPlain,
    unifiedConfirmed,
    unifiedPending,
    other: otherChainPlain.map((c) => ({ chain: c.chain, balance: c.balance })),
    buckets: buckets.map((b) => ({ id: b.id, balance: b.balance })),
  });

  // `complete` must be conservative: repair refuses unless true. For a
  // ledger_ahead we also need the diagnostics, otherwise we cannot tell a
  // real loss from funds parked outside Arc.
  const complete =
    primaryComplete &&
    (status === "balanced" ||
      status === "onchain_ahead" ||
      (status === "ledger_ahead" && diagnosticComplete));

  return {
    orgId,
    walletId: wallet?.id ?? null,
    walletAddress: wallet?.arcAddress ?? null,
    settlementChain: wallet?.chain ?? null,
    defaultLedgerAccountId: org?.defaultLedgerAccountId ?? null,
    ledgerTotal,
    activeLedgerTotal,
    buckets,
    arcPlain,
    arcBalanceSource,
    unifiedConfirmed,
    unifiedPending,
    unifiedByChain,
    otherChainPlain,
    totalControlled,
    drift,
    tolerance,
    status,
    fundsLocation,
    complete,
    errors,
    fingerprint,
    observedAt: new Date().toISOString(),
  };
}

/**
 * Circle returns a decimal string, sometimes with more than 6 decimal
 * places. `toSmallestUnitRounded` floors/rounds it to micro-USDC and
 * rejects negative/odd shapes; a malformed value here must not silently
 * become 0 (which would look like a whale-sized drift and might trigger a
 * repair), so throw and let the caller mark the read failed.
 */
function toBigIntAmount(raw: string): bigint {
  return toSmallestUnitRounded(raw);
}

const ERC20_BALANCE_ABI = parseAbi([
  "function balanceOf(address) view returns (uint256)",
]);

/**
 * Independent truth read straight from an EVM chain's USDC contract. Used as
 * a fallback when Circle's balance endpoint fails or the wallet isn't derived
 * on that chain yet — never as the primary path, because Circle is the
 * custodian whose ledger actually moves the funds.
 */
export async function readUsdcBalanceViaRpc(address: string, chain: Chain): Promise<bigint> {
  const metadata = EVM_ASSET_CHAIN_METADATA[chain];
  if (!metadata) {
    throw new Error(`No USDC contract metadata configured for chain ${chain}.`);
  }
  const rpcUrl = getChainRpcUrl(chain);
  if (!rpcUrl) {
    throw new Error(`No RPC URL configured for chain ${chain}.`);
  }
  const client = createPublicClient({ transport: http(rpcUrl) });
  const raw = await client.readContract({
    address: metadata.usdcAddress,
    abi: ERC20_BALANCE_ABI,
    functionName: "balanceOf",
    args: [address as `0x${string}`],
  });
  return raw;
}

/** Human-readable one-liner used by the worker's alert log. */
export function describeReconciliation(r: OrgReconciliation): string {
  const fmt = (v: bigint | null) => (v === null ? "?" : v.toString());
  return (
    `org=${r.orgId} status=${r.status} location=${r.fundsLocation} ` +
    `ledger=${fmt(r.ledgerTotal)} arc=${fmt(r.arcPlain)} ` +
    `ubConfirmed=${fmt(r.unifiedConfirmed)} ubPending=${fmt(r.unifiedPending)} ` +
    `drift=${fmt(r.drift)} complete=${r.complete}` +
    (r.errors.length ? ` errors=${JSON.stringify(r.errors)}` : "")
  );
}
