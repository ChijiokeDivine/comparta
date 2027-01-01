// lib/reconciliation/repair.ts
//
// Applies a correction for a ledger-vs-onchain mismatch discovered by
// lib/reconciliation/ledgerOnchain.ts. Two entry points:
//
//   - reconcileConfirmedOnchainBookings(orgId)
//       Heals the narrow, common failure first: a CONFIRMED Arc transaction
//       whose LedgerEntry never landed (webhook/process died mid-confirm).
//       This is purely additive and idempotent — recordEntry()'s
//       (referenceType, referenceId, direction) unique key means a retry
//       can never double-book. It does NOT touch non-Arc transactions:
//       under hybrid model C the ledger only mirrors the Arc plain balance.
//
//   - applyReconciliationRepair({ orgId, expectedFingerprint, ... })
//       Corrects whatever drift REMAINS after the booking pass, by writing
//       append-only ADJUSTMENT entries. Callers either pass explicit
//       bucket allocations (operator decision) or let the auto policy
//       choose. The auto policy only ever writes off drift when the money
//       is provably somewhere Comparta still controls (Unified Balance or
//       another registered chain). A genuinely missing balance is NEVER
//       silently written off — it is escalated instead.
//
// Every write goes through lib/ledger/engine.ts#recordEntry inside a single
// Postgres transaction, so a repair is all-or-nothing. The expected
// fingerprint is re-validated immediately before writing; a repair planned
// against a stale read can never be applied.

import { prisma } from "@/lib/db/prisma";
import { recordEntry, InsufficientBalanceError } from "@/lib/ledger/engine";
import { resolveDefaultLedgerAccountId } from "@/lib/transfers/receive";
import { toDecimalString } from "@/lib/circle/amount";
import { flagLedgerOnchainDrift } from "@/lib/notifications/notify";
import {
  readOrgReconciliation,
  describeReconciliation,
  type OrgReconciliation,
} from "./ledgerOnchain";
import type { LedgerAccountType, Prisma } from "@/app/generated/prisma/client";

export class ReconciliationRepairError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "NOTHING_TO_DO"
      | "INCOMPLETE_READ"
      | "STALE_STATE"
      | "MISSING_FUNDS"
      | "INVALID_ALLOCATION"
      | "INSUFFICIENT_BALANCE"
      | "NO_DEFAULT_BUCKET"
  ) {
    super(message);
    this.name = "ReconciliationRepairError";
  }
}

export interface RepairAllocation {
  ledgerAccountId: string;
  /** Positive micro-USDC amount. */
  amount: bigint;
}

export interface RepairPlan {
  orgId: string;
  direction: "DEBIT" | "CREDIT";
  /** Total being adjusted, always positive. */
  total: bigint;
  allocations: RepairAllocation[];
  fingerprint: string;
  reason: string;
}

export interface ApplyRepairInput {
  orgId: string;
  /** Fingerprint from the read that motivated this repair. Guard against stale plans. */
  expectedFingerprint: string;
  /** Operator-supplied allocations. Omit to use the deterministic auto policy. */
  allocations?: { ledgerAccountId: string; amount: bigint }[];
  /** Human-readable reason, logged and embedded in the ledger reference id. */
  reason: string;
  /** Stable idempotency key. Defaults to the fingerprint (see module docstring). */
  repairKey?: string;
  /**
   * Allow writing off a drift even when fundsLocation === "missing".
   * Default false: money that cannot be found is escalated, never written off.
   */
  allowMissingFunds?: boolean;
}

export interface ApplyRepairResult {
  applied: boolean;
  plan: RepairPlan;
  entries: {
    ledgerAccountId: string;
    direction: "DEBIT" | "CREDIT";
    amount: string;
  }[];
  ledgerTotalBefore: string;
  ledgerTotalAfter: string;
  arcPlain: string | null;
}

/**
 * Default bucket priority for an automatic write-off. The operating/spending
 * account is the one money actually leaves from, so it absorbs the loss
 * first; then the other liquid buckets. Savings/reserve last, since draining
 * them is the most surprising outcome for a user.
 */
const DEBIT_PRIORITY: LedgerAccountType[] = [
  "OPERATING",
  "CUSTOM",
  "PAYROLL",
  "RESERVE",
  "SAVINGS",
];

function priorityOf(type: LedgerAccountType): number {
  const i = DEBIT_PRIORITY.indexOf(type);
  return i === -1 ? DEBIT_PRIORITY.length : i;
}

/**
 * Computes the allocations a repair would use, without writing anything.
 * For DEBIT (ledger ahead of Arc) it drains non-archived buckets in
 * DEBIT_PRIORITY order, default account first. For CREDIT (Arc ahead of
 * ledger) it credits the org's default bucket.
 */
export function planReconciliationRepair(
  result: OrgReconciliation,
  input: {
    allocations?: { ledgerAccountId: string; amount: bigint }[];
    reason: string;
    allowMissingFunds?: boolean;
  }
): RepairPlan {
  if (result.status === "balanced") {
    throw new ReconciliationRepairError("Ledger already matches Arc onchain.", "NOTHING_TO_DO");
  }
  if (!result.complete || result.drift === null) {
    throw new ReconciliationRepairError(
      `Cannot plan a repair: ${describeReconciliation(result)}`,
      "INCOMPLETE_READ"
    );
  }

  const direction: "DEBIT" | "CREDIT" = result.drift > 0n ? "DEBIT" : "CREDIT";
  const total = result.drift > 0n ? result.drift : -result.drift;

  if (direction === "DEBIT" && result.fundsLocation === "missing" && !input.allowMissingFunds) {
    throw new ReconciliationRepairError(
      `Ledger is ahead of Arc by ${toDecimalString(total)} USDC and that value is NOT in ` +
        `Unified Balance or on any registered chain. Refusing to write it off automatically - ` +
        `escalate for manual investigation.`,
      "MISSING_FUNDS"
    );
  }

  let allocations: RepairAllocation[];

  if (input.allocations) {
    const seen = new Set<string>();
    let sum = 0n;
    allocations = input.allocations.map((a) => {
      if (a.amount <= 0n) {
        throw new ReconciliationRepairError("Each allocation must be positive.", "INVALID_ALLOCATION");
      }
      if (seen.has(a.ledgerAccountId)) {
        throw new ReconciliationRepairError("Duplicate bucket in allocations.", "INVALID_ALLOCATION");
      }
      seen.add(a.ledgerAccountId);
      sum += a.amount;
      return { ledgerAccountId: a.ledgerAccountId, amount: a.amount };
    });
    if (sum !== total) {
      throw new ReconciliationRepairError(
        `Allocations must sum to ${toDecimalString(total)} USDC, got ${toDecimalString(sum)}.`,
        "INVALID_ALLOCATION"
      );
    }
  } else if (direction === "DEBIT") {
    const defaultId = result.defaultLedgerAccountId;
    const candidates = result.buckets
      .filter((b) => !b.archived && b.balance > 0n)
      .sort((a, b) => {
        // Default bucket (Organization.defaultLedgerAccountId) first, then priority.
        if (a.id === defaultId) return -1;
        if (b.id === defaultId) return 1;
        const p = priorityOf(a.type) - priorityOf(b.type);
        return p !== 0 ? p : a.name.localeCompare(b.name);
      });

    allocations = [];
    let remaining = total;
    for (const bucket of candidates) {
      if (remaining <= 0n) break;
      const take = bucket.balance < remaining ? bucket.balance : remaining;
      allocations.push({ ledgerAccountId: bucket.id, amount: take });
      remaining -= take;
    }
    if (remaining > 0n) {
      throw new ReconciliationRepairError(
        `Active buckets only hold ${toDecimalString(total - remaining)} USDC but ` +
          `${toDecimalString(total)} must be debited. Archived buckets may still hold funds; ` +
          `pass explicit allocations.`,
        "INSUFFICIENT_BALANCE"
      );
    }
  } else {
    // CREDIT: Arc has more than the ledger. Put it in the org's default bucket.
    const defaultId =
      result.defaultLedgerAccountId ??
      result.buckets.find((b) => !b.archived)?.id ??
      null;
    if (!defaultId) {
      throw new ReconciliationRepairError(
        "No active ledger bucket to credit.",
        "NO_DEFAULT_BUCKET"
      );
    }
    allocations = [{ ledgerAccountId: defaultId, amount: total }];
  }

  return {
    orgId: result.orgId,
    direction,
    total,
    allocations,
    fingerprint: result.fingerprint,
    reason: input.reason,
  };
}

/**
 * Applies a repair plan atomically. Re-reads the ledger inside the
 * transaction and refuses if any involved bucket changed since the plan was
 * made, so a stale plan can never compound a drift.
 */
export async function applyReconciliationRepair(
  input: ApplyRepairInput
): Promise<ApplyRepairResult> {
  const before = await readOrgReconciliation(input.orgId);
  if (before.fingerprint !== input.expectedFingerprint) {
    throw new ReconciliationRepairError(
      "The wallet or ledger changed since this repair was prepared. Re-read and try again.",
      "STALE_STATE"
    );
  }

  const plan = planReconciliationRepair(before, {
    allocations: input.allocations,
    reason: input.reason,
    allowMissingFunds: input.allowMissingFunds,
  });

  if (plan.total === 0n) {
    throw new ReconciliationRepairError("Nothing to repair.", "NOTHING_TO_DO");
  }

  const repairKey = input.repairKey ?? `auto:${plan.fingerprint}`;
  const expectedById = new Map(
    before.buckets.map((b) => [b.id, b.balance] as const)
  );

  const entries: ApplyRepairResult["entries"] = [];

  await prisma.$transaction(async (tx) => {
    for (const allocation of plan.allocations) {
      const account = await tx.ledgerAccount.findFirst({
        where: { id: allocation.ledgerAccountId, orgId: input.orgId },
        select: { id: true, name: true, archived: true },
      });
      if (!account) {
        throw new ReconciliationRepairError(
          `Bucket ${allocation.ledgerAccountId} does not belong to this org.`,
          "INVALID_ALLOCATION"
        );
      }

      // Stale-state guard: the plan was computed from `before`. If this
      // bucket moved since then, abort the whole repair (transaction rolls
      // back) rather than debiting an amount that no longer fits.
      const actual = await getBalanceTx(tx, account.id);
      const expected = expectedById.get(account.id);
      if (expected === undefined || actual !== expected) {
        throw new ReconciliationRepairError(
          `Bucket ${account.name} changed since the reconciliation read ` +
            `(was ${expected ?? "?"}, now ${actual}). Re-read and try again.`,
          "STALE_STATE"
        );
      }

      try {
        await recordEntry(
          {
            ledgerAccountId: account.id,
            amount: allocation.amount,
            direction: plan.direction,
            referenceType: "ADJUSTMENT",
            referenceId: `reconciliation:${repairKey}:${account.id}`,
            allowNegative: false,
          },
          tx
        );
      } catch (err) {
        if (err instanceof InsufficientBalanceError) {
          throw new ReconciliationRepairError(
            `Bucket ${account.name} has insufficient balance for this repair.`,
            "INSUFFICIENT_BALANCE"
          );
        }
        throw err;
      }

      entries.push({
        ledgerAccountId: account.id,
        direction: plan.direction,
        amount: toDecimalString(allocation.amount),
      });
    }
  });

  // Do NOT re-read external custody here: the repair is already committed,
  // and a transient Circle/RPC failure after commit must not turn a
  // successful repair into a 500. The arithmetic is exact and deterministic.
  const ledgerTotalAfter =
    plan.direction === "CREDIT"
      ? before.ledgerTotal + plan.total
      : before.ledgerTotal - plan.total;

  console.log(
    `[reconciliation] APPLIED repair org=${input.orgId} direction=${plan.direction} ` +
      `total=${toDecimalString(plan.total)} reason="${input.reason}" ` +
      `ledger ${toDecimalString(before.ledgerTotal)} -> ${toDecimalString(ledgerTotalAfter)} ` +
      `status=${before.status} location=${before.fundsLocation}`
  );

  return {
    applied: true,
    plan,
    entries,
    ledgerTotalBefore: toDecimalString(before.ledgerTotal),
    ledgerTotalAfter: toDecimalString(ledgerTotalAfter),
    arcPlain: before.arcPlain === null ? null : toDecimalString(before.arcPlain),
  };
}

/** Balance read inside an existing transaction (mirrors engine#getBalance). */
async function getBalanceTx(
  tx: Prisma.TransactionClient,
  ledgerAccountId: string
): Promise<bigint> {
  const latest = await tx.ledgerEntry.findFirst({
    where: { ledgerAccountId },
    orderBy: { createdAt: "desc" },
    select: { balanceAfter: true },
  });
  return latest?.balanceAfter ?? 0n;
}

// ─────────────────────────────────────────────────────────────────────────
// Confirmed-transaction booking pass
// ─────────────────────────────────────────────────────────────────────────

export interface BookingRepairResult {
  orgId: string;
  /** Confirmed settlement-chain txs inspected. */
  inspected: number;
  /** Txs that were missing a ledger entry and got one now. */
  booked: {
    onchainTransactionId: string;
    direction: "IN" | "OUT";
    amount: string;
    ledgerAccountId: string;
  }[];
  /** Txs that could not be booked automatically (missing source bucket, etc). */
  skipped: { onchainTransactionId: string; reason: string }[];
}

/**
 * Ensures every CONFIRMED transaction on the org's settlement (Arc) wallet
 * has the matching LedgerEntry. This is the reconciliation pass for the
 * specific failure "Circle settled it, our webhook/confirm step did not
 * book it."
 *
 * Deliberately scoped to `chain === settlementChain`: cross-chain rows are
 * evidence of Unified Balance activity, which is outside the ledger under
 * model C. sendUnified.ts books the Arc top-up portion itself.
 *
 * Safe to run every sweep: recordEntry() is idempotent, so an already-booked
 * tx is a no-op.
 */
export async function reconcileConfirmedOnchainBookings(
  orgId: string
): Promise<BookingRepairResult> {
  const result: BookingRepairResult = { orgId, inspected: 0, booked: [], skipped: [] };

  const { getNetworkProfile, resolveAppNetwork } = await import("@/lib/config/network");
  const settlementChain = getNetworkProfile(resolveAppNetwork()).chain;

  const wallet = await prisma.wallet.findFirst({
    where: { orgId, chain: settlementChain },
    select: { id: true, orgId: true },
  });
  if (!wallet) return result;

  const txs = await prisma.onchainTransaction.findMany({
    where: { walletId: wallet.id, status: "CONFIRMED", chain: settlementChain },
    orderBy: { createdAt: "asc" },
  });

  for (const tx of txs) {
    result.inspected += 1;

    // A Unified Balance withdrawal settles ON Arc, but from the ORG's
    // perspective it is money ARRIVING (its ledger effect is a CREDIT,
    // written by withdrawUnifiedBalance.ts under ub-withdraw:<txHash>). The
    // generic OUT rule below would debit the bucket instead. Never infer a
    // direction for these — leave them to the withdrawal path / drift check.
    if (tx.referenceType === "ADJUSTMENT" && tx.referenceId?.startsWith("ub-withdraw:")) {
      result.skipped.push({
        onchainTransactionId: tx.id,
        reason: "Unified Balance withdrawal — ledger effect is a credit, handled by its own path.",
      });
      continue;
    }

    // CompartaClaim escrow movements (org wallet -> claim contract on funding,
    // claim contract -> org wallet on an expired-claim reclaim) are booked by
    // lib/claims/* under (CLAIM, claimId, DEBIT/CREDIT) — never under
    // ONCHAIN_TX:<tx.id>. Booking them again here would double-debit the
    // source bucket or double-credit the default bucket. The claims module has
    // its own idempotent repair paths (repairActiveClaimAccounting and the
    // RECLAIMED-but-uncredited retry in reconcileClaims).
    if (tx.referenceType === "CLAIM") {
      result.skipped.push({
        onchainTransactionId: tx.id,
        reason: "CompartaClaim escrow movement — booked by the claims module under (CLAIM, claimId).",
      });
      continue;
    }

    // "Already booked?" must be broader than (ONCHAIN_TX, tx.id): several
    // legitimate paths deliberately use a different reference — agent-wallet
    // funding (ADJUSTMENT:agent-fund:<txHash>), Unified Balance withdrawals
    // (ADJUSTMENT:ub-withdraw:<txHash>), and the Arc→Gateway top-up
    // (ADJUSTMENT:unified-topup:<onchainTxId>). Booking any of those again
    // would double-count. A match on tx.id or the tx hash in ANY referenceId
    // proves this settlement is already represented in the ledger.
    const referenceMatches: Prisma.LedgerEntryWhereInput[] = [{ referenceId: tx.id }];
    if (tx.txHash) referenceMatches.push({ referenceId: { contains: tx.txHash } });
    const existing = await prisma.ledgerEntry.findFirst({
      where: { OR: referenceMatches },
      select: { id: true },
    });
    if (existing) continue;

    try {
      if (tx.direction === "IN") {
        const ledgerAccountId = await prisma.$transaction((dbTx) =>
          resolveDefaultLedgerAccountId(dbTx, orgId, wallet.id)
        );
        if (!ledgerAccountId) {
          result.skipped.push({
            onchainTransactionId: tx.id,
            reason: "No default ledger bucket to credit.",
          });
          continue;
        }
        await recordEntry({
          ledgerAccountId,
          amount: tx.amount,
          direction: "CREDIT",
          referenceType: "ONCHAIN_TX",
          referenceId: tx.id,
        });
        result.booked.push({
          onchainTransactionId: tx.id,
          direction: "IN",
          amount: toDecimalString(tx.amount),
          ledgerAccountId,
        });
      } else {
        if (!tx.fromLedgerAccountId) {
          result.skipped.push({
            onchainTransactionId: tx.id,
            reason: "Outbound tx has no fromLedgerAccountId.",
          });
          continue;
        }
        await recordEntry({
          ledgerAccountId: tx.fromLedgerAccountId,
          amount: tx.amount,
          direction: "DEBIT",
          referenceType: "ONCHAIN_TX",
          referenceId: tx.id,
        });
        result.booked.push({
          onchainTransactionId: tx.id,
          direction: "OUT",
          amount: toDecimalString(tx.amount),
          ledgerAccountId: tx.fromLedgerAccountId,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      result.skipped.push({ onchainTransactionId: tx.id, reason: message });
      if (err instanceof InsufficientBalanceError) {
        console.error(
          `[reconciliation] confirmed OUT tx ${tx.id} cannot be booked: source bucket lacks ` +
            `balance (${message}). Manual ledger review needed.`
        );
      } else {
        console.error(`[reconciliation] booking tx ${tx.id} failed`, err);
      }
    }
  }

  if (result.booked.length) {
    console.log(
      `[reconciliation] org=${orgId} booked ${result.booked.length} previously-unbooked ` +
        `confirmed tx(s): ${JSON.stringify(result.booked)}`
    );
  }

  return result;
}

/**
 * The full sweep for one org:
 *   1. book any confirmed-but-unbooked settlement tx,
 *   2. re-read the position,
 *   3. auto-repair a provable outside-settlement drift,
 *   4. escalate anything that is genuinely missing or needs a human.
 */
export async function reconcileOrgLedgerToOnchain(
  orgId: string,
  options: { autoRepair?: boolean; reason?: string } = {}
): Promise<{
  booking: BookingRepairResult;
  reconciliation: OrgReconciliation;
  repaired: ApplyRepairResult | null;
  escalated: boolean;
}> {
  const booking = await reconcileConfirmedOnchainBookings(orgId);
  const reconciliation = await readOrgReconciliation(orgId);

  if (reconciliation.status === "balanced" || reconciliation.status === "unavailable") {
    return { booking, reconciliation, repaired: null, escalated: false };
  }

  // Ledger ahead of Arc, and the value is provably still in Unified Balance /
  // on another chain. Aligning the ledger to Arc is pure reclassification,
  // not a loss, so this is safe to do unattended.
  //
  // Deliberately NOT auto-applied to `onchain_ahead` (Arc has more than the
  // ledger): a late inbound webhook or an in-flight deposit could still be
  // booking that money, and auto-crediting would double-count it. The
  // booking pass above already credits confirmed-but-unbooked Arc txs, so
  // anything left is escalated for a human.
  if (
    options.autoRepair !== false &&
    reconciliation.complete &&
    reconciliation.status === "ledger_ahead" &&
    reconciliation.fundsLocation === "outside_settlement"
  ) {
    const repaired = await applyReconciliationRepair({
      orgId,
      expectedFingerprint: reconciliation.fingerprint,
      reason: options.reason ?? "Automatic reconciliation: funds verified outside Arc settlement.",
    });
    const after = await readOrgReconciliation(orgId);
    return { booking, reconciliation: after, repaired, escalated: false };
  }

  await flagLedgerOnchainDrift(reconciliation);

  return { booking, reconciliation, repaired: null, escalated: true };
}
