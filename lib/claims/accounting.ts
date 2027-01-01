// lib/claims/accounting.ts
//
// Ledger + OnchainTransaction bookkeeping for claims. Kept in one module so
// the synchronous paths (create / reclaim), the recovery reconciler and the
// inbound circle-webhook handler all write the SAME idempotent records:
//
//   - Escrow funding DEBITs the source bucket with (CLAIM, claimId, DEBIT).
//   - Reclaim returns CREDIT the source bucket with (CLAIM, claimId, CREDIT).
//   - The org wallet's OnchainTransaction history gets an OUT row for the
//     escrow funding and an IN row when an expired claim is reclaimed, so
//     wallet activity and the ledger stay in lockstep (ledger total == Arc
//     wallet balance, see lib/reconciliation/ledgerOnchain.ts).
//
// recordEntry is idempotent on (referenceType, referenceId, direction), so
// any of these paths can retry safely without double-debiting/crediting.

import type { Claim, Chain, Wallet } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/prisma";
import { InsufficientBalanceError, recordEntry } from "@/lib/ledger/engine";
import { ClaimError } from "./errors";

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "P2002"
  );
}

/** Debits the source bucket for a newly funded escrow. Idempotent per claimId. */
export async function debitBucketForClaim(claim: Claim): Promise<void> {
  try {
    await recordEntry({
      ledgerAccountId: claim.fromLedgerAccountId,
      amount: claim.amount,
      direction: "DEBIT",
      referenceType: "CLAIM",
      referenceId: claim.claimId,
      // The USDC already left the org wallet on-chain; never let a stale
      // local balance abort the ledger update (recordEntry still locks the
      // row and would go negative only in a true over-spend race).
      allowNegative: true,
    });
  } catch (err) {
    if (err instanceof InsufficientBalanceError) {
      // allowNegative should make this unreachable, but keep a loud fallback.
      console.error(
        `[claims] CRITICAL: escrow ${claim.claimId} is funded on-chain but ledger debit failed for bucket ${claim.fromLedgerAccountId}`,
        err
      );
      throw new ClaimError(
        "The claim was funded on-chain but the bucket balance could not be updated. Do not retry.",
        "LEDGER_FAILED",
        err
      );
    }
    throw err;
  }
}

/**
 * Guarantees the claim's funding DEBIT exists before a reclaim CREDIT is
 * written. A reclaim can be observed on-chain (by the webhook or a later
 * reconcile) before the funding debit was recorded locally; writing the
 * debit first keeps the pair net-zero and the ledger truthful.
 */
async function ensureClaimDebited(claim: Claim): Promise<void> {
  const existing = await prisma.ledgerEntry.findFirst({
    where: {
      referenceType: "CLAIM",
      referenceId: claim.claimId,
      direction: "DEBIT",
    },
    select: { id: true },
  });
  if (existing) return;
  await recordEntry({
    ledgerAccountId: claim.fromLedgerAccountId,
    amount: claim.amount,
    direction: "DEBIT",
    referenceType: "CLAIM",
    referenceId: claim.claimId,
    allowNegative: true,
  });
}

/**
 * Credits the source bucket when escrowed USDC comes back to it: either an
 * expired claim was reclaimed, or the recipient claimed the funds to the
 * sending org's own wallet (a self-claim — net zero for the bucket). Idempotent
 * on (CLAIM, claimId, CREDIT); first guarantees the funding DEBIT exists.
 */
export async function creditBucketForClaimReturn(claim: Claim): Promise<void> {
  try {
    await ensureClaimDebited(claim);
    await recordEntry({
      ledgerAccountId: claim.fromLedgerAccountId,
      amount: claim.amount,
      direction: "CREDIT",
      referenceType: "CLAIM",
      referenceId: claim.claimId,
    });
  } catch (err) {
    console.error(
      `[claims] CRITICAL: claim ${claim.claimId} returned funds on-chain but ledger credit failed for bucket ${claim.fromLedgerAccountId}`,
      err
    );
    throw new ClaimError(
      "The claim funds returned on-chain but crediting the bucket failed. It will be retried automatically.",
      "LEDGER_FAILED",
      err
    );
  }
  if (!claim.ledgerCreditedAt) {
    await prisma.claim
      .updateMany({
        where: { id: claim.id, ledgerCreditedAt: null },
        data: { ledgerCreditedAt: new Date() },
      })
      .catch((err) => {
        console.error(`[claims] could not stamp ledgerCreditedAt for ${claim.claimId}`, err);
      });
  }
}

/** Alias kept for the reclaim path. */
export const creditBucketForReclaim = creditBucketForClaimReturn;

/**
 * Records the org wallet's OUT transaction for a funded escrow. Best-effort:
 * a P2002 means another path (webhook/reconciler) already wrote it.
 */
export async function recordClaimOutflowTx(input: {
  claim: Claim;
  wallet: { id: string; chain: Chain };
  txHash: string;
  circleTransactionId?: string | null;
  claimContractAddress: string;
}): Promise<void> {
  try {
    await prisma.onchainTransaction.create({
      data: {
        walletId: input.wallet.id,
        txHash: input.txHash,
        circleTransactionId: input.circleTransactionId ?? input.txHash,
        direction: "OUT",
        amount: input.claim.amount,
        counterpartyAddress: input.claimContractAddress,
        chain: input.wallet.chain,
        sourceChain: input.wallet.chain,
        status: "CONFIRMED",
        confirmedAt: new Date(),
        submittedAt: input.claim.createdAt,
        idempotencyKey: `claim-out:${input.claim.claimId}`,
        referenceType: "CLAIM",
        referenceId: input.claim.claimId,
        fromLedgerAccountId: input.claim.fromLedgerAccountId,
        memo: input.claim.memo ?? "Email claim",
      },
    });
  } catch (err) {
    if (isUniqueViolation(err)) return;
    console.error(`[claims] could not record OUT tx for claim ${input.claim.claimId}`, err);
  }
}

/**
 * Records the org wallet's IN transaction when an expired claim is reclaimed.
 * Best-effort: the Circle inbound webhook adopts this row by (walletId, txHash)
 * and then skips its own default-bucket credit for claim returns.
 */
export async function recordClaimReclaimInTx(input: {
  claim: Claim;
  wallet: { id: string; chain: Chain };
  txHash: string;
  circleTransactionId?: string | null;
  claimContractAddress: string;
  /** Human-readable wallet history note; defaults to the reclaim wording. */
  memo?: string;
}): Promise<void> {
  const memo = input.memo ?? "Reclaimed expired claim";
  try {
    // If the Circle inbound webhook observed the transfer first it already
    // created the wallet IN row (without crediting the default bucket — see
    // lib/transfers/receive.ts). Adopt that row as the claim return instead
    // of creating a duplicate.
    const existing = await prisma.onchainTransaction.findFirst({
      where: { walletId: input.wallet.id, txHash: input.txHash },
      select: {
        id: true,
        referenceType: true,
        referenceId: true,
        circleTransactionId: true,
      },
    });
    if (existing) {
      await prisma.onchainTransaction.update({
        where: { id: existing.id },
        data: {
          status: "CONFIRMED",
          confirmedAt: new Date(),
          referenceType: existing.referenceType ?? "CLAIM",
          referenceId: existing.referenceId ? undefined : input.claim.claimId,
          memo,
          ...(input.circleTransactionId
            ? { circleTransactionId: input.circleTransactionId }
            : {}),
        },
      });
      return;
    }
    await prisma.onchainTransaction.create({
      data: {
        walletId: input.wallet.id,
        txHash: input.txHash,
        circleTransactionId: input.circleTransactionId ?? `claim-reclaim:${input.claim.claimId}`,
        direction: "IN",
        amount: input.claim.amount,
        counterpartyAddress: input.claimContractAddress,
        chain: input.wallet.chain,
        sourceChain: input.wallet.chain,
        status: "CONFIRMED",
        confirmedAt: new Date(),
        submittedAt: new Date(),
        idempotencyKey: `claim-reclaim-in:${input.claim.claimId}`,
        referenceType: "CLAIM",
        referenceId: input.claim.claimId,
        memo,
      },
    });
  } catch (err) {
    if (isUniqueViolation(err)) return;
    console.error(`[claims] could not record reclaim IN tx for claim ${input.claim.claimId}`, err);
  }
}

export async function loadClaimWallet(walletId: string): Promise<Wallet> {
  const wallet = await prisma.wallet.findUnique({ where: { id: walletId } });
  if (!wallet) throw new ClaimError("Wallet not found for claim.", "ACCOUNT_NOT_FOUND");
  return wallet;
}
