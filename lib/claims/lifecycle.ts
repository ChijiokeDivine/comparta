// lib/claims/lifecycle.ts
//
// Moves a local Claim row through its lifecycle while keeping the ledger and
// wallet history in sync with what is actually on-chain.
//
// The contract is the source of truth: a claim only becomes ACTIVE (and the
// source bucket only gets debited) once getClaim(claimId).status == Active.
// A claim becomes CLAIMED / RECLAIMED locally only after the corresponding
// chain state is observed, and a reclaim only credits the bucket once the
// USDC is back in the org wallet.

import type { Claim, ClaimMethod } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/prisma";
import {
  readOnchainClaim,
  getClaimContractAddress,
  type OnchainClaim,
} from "./contract";
import { ZERO_BYTES32 } from "./ids";
import {
  creditBucketForClaimReturn,
  debitBucketForClaim,
  recordClaimOutflowTx,
  recordClaimReclaimInTx,
} from "./accounting";
import { ClaimError } from "./errors";

/**
 * True when a claim's payout went back to the sending org's own wallet
 * (recipient == sender). In that case the USDC left the org wallet into the
 * escrow and came straight back, so the source bucket must be credited back
 * (net zero) instead of staying debited.
 */
export function isSelfClaim(
  claim: Pick<Claim, "claimedByAddress" | "senderAddress">
): boolean {
  return Boolean(
    claim.claimedByAddress &&
      claim.claimedByAddress.toLowerCase() === claim.senderAddress.toLowerCase()
  );
}

/**
 * Books a self-claimed payout: credits the source bucket (net zero with the
 * funding debit) and records the wallet IN transaction. Idempotent.
 */
export async function creditSelfClaimReturn(claim: Claim): Promise<Claim> {
  await creditBucketForClaimReturn(claim);
  let updated =
    (await prisma.claim.findUnique({ where: { id: claim.id } })) ?? claim;
  const txHash = updated.claimTxHash;
  if (txHash) {
    const wallet = await prisma.wallet.findUnique({
      where: { id: updated.walletId },
    });
    if (wallet) {
      await recordClaimReclaimInTx({
        claim: updated,
        wallet,
        txHash,
        circleTransactionId: null,
        claimContractAddress:
          updated.contractAddress ?? getClaimContractAddress(),
        memo: "Claimed to own wallet",
      });
      updated =
        (await prisma.claim.findUnique({ where: { id: updated.id } })) ??
        updated;
    }
  }
  return updated;
}

/**
 * Repairs a self-claimed claim whose source-bucket credit never landed
 * (e.g. the process died after the payout tx confirmed). Returns the updated
 * row when it repaired something, else null.
 */
export async function repairSelfClaimReturn(claim: Claim): Promise<Claim | null> {
  if (claim.status !== "CLAIMED") return null;
  if (claim.ledgerCreditedAt) return null;
  if (!isSelfClaim(claim)) return null;
  return creditSelfClaimReturn(claim);
}

/**
 * Activates a PENDING/ACTIVE claim from chain state: persists the true
 * expiresAt, debits the source bucket (idempotent) and records the wallet's
 * OUT transaction when the funding tx hash is known.
 */
export async function activateClaimRow(
  claim: Claim,
  onchain: OnchainClaim,
  opts: {
    createTxHash?: string | null;
    circleTransactionId?: string | null;
    claimContractAddress?: string;
  } = {}
): Promise<Claim> {
  if (onchain.status !== "ACTIVE") {
    throw new ClaimError(
      `Cannot activate claim ${claim.claimId}: on-chain status is ${onchain.status}.`,
      "PROVIDER_ERROR"
    );
  }
  if (onchain.sender.toLowerCase() !== claim.senderAddress.toLowerCase()) {
    throw new ClaimError(
      `On-chain sender for ${claim.claimId} does not match the recorded sender.`,
      "PROVIDER_ERROR"
    );
  }
  if (onchain.amount !== claim.amount) {
    throw new ClaimError(
      `On-chain amount for ${claim.claimId} does not match the recorded amount.`,
      "PROVIDER_ERROR"
    );
  }

  const expiresAt = new Date(onchain.expiresAt * 1000);
  let updated = claim;
  if (claim.status === "PENDING" || claim.status === "ACTIVE") {
    updated = await prisma.claim.update({
      where: { id: claim.id },
      data: {
        status: "ACTIVE",
        expiresAt,
        ...(opts.createTxHash ? { createTxHash: opts.createTxHash } : {}),
      },
    });
  }

  // Idempotent on (CLAIM, claimId, DEBIT). For already-ACTIVE rows this is a
  // cheap no-op read that repairs a missing debit after a partial failure.
  await debitBucketForClaim(updated);

  const txHash = opts.createTxHash ?? updated.createTxHash;
  if (txHash) {
    const wallet = await prisma.wallet.findUnique({ where: { id: updated.walletId } });
    if (wallet) {
      await recordClaimOutflowTx({
        claim: updated,
        wallet,
        txHash,
        circleTransactionId: opts.circleTransactionId,
        claimContractAddress: opts.claimContractAddress ?? getClaimContractAddress(),
      });
    }
  }

  return updated;
}

/** Marks a claim CLAIMED after the recipient payout tx succeeded on-chain. */
export async function markClaimClaimed(
  claimId: string,
  input: { method: ClaimMethod; recipient: string; txHash?: string | null }
): Promise<Claim> {
  const before = await prisma.claim.findUnique({
    where: { claimId },
    select: { senderAddress: true },
  });
  // The settle tx is confirmed on-chain, so every non-terminal local state
  // (including a concurrent RECLAIMING attempt that will revert) becomes
  // CLAIMED.
  await prisma.claim.updateMany({
    where: { claimId, status: { not: "CLAIMED" } },
    data: {
      status: "CLAIMED",
      claimMethod: input.method,
      claimedByAddress: input.recipient,
      ...(input.txHash ? { claimTxHash: input.txHash } : {}),
      claimedAt: new Date(),
      reclaimedAt: null,
      reclaimTxHash: null,
    },
  });
  let updated = await prisma.claim.findUniqueOrThrow({ where: { claimId } });

  // Payout to the org's own sending wallet: the USDC is back in the same
  // on-chain wallet, so the source bucket must be credited back (net zero)
  // and the wallet IN history recorded — otherwise the dashboard bucket stays
  // debited while the wallet balance is up.
  const paidToSender =
    Boolean(before) &&
    input.recipient.toLowerCase() === before!.senderAddress.toLowerCase();
  if (paidToSender && (updated.status === "CLAIMED" || updated.status === "RECLAIMED")) {
    updated = await creditSelfClaimReturn(updated);
  }
  return updated;
}

/**
 * Repairs missing bookkeeping (bucket debit + wallet OUT tx) for a claim that
 * is already ACTIVE both locally and on-chain. Called by the reconciler cron,
 * never on the public read path.
 */
export async function repairActiveClaimAccounting(claim: Claim): Promise<void> {
  const [debit, outflow] = await Promise.all([
    prisma.ledgerEntry.findFirst({
      where: {
        referenceType: "CLAIM",
        referenceId: claim.claimId,
        direction: "DEBIT",
      },
      select: { id: true },
    }),
    claim.createTxHash
      ? prisma.onchainTransaction.findFirst({
          where: { walletId: claim.walletId, txHash: claim.createTxHash },
          select: { id: true },
        })
      : Promise.resolve(null),
  ]);
  if (debit && (outflow || !claim.createTxHash)) return;
  const onchain = await readOnchainClaim(claim.claimId);
  if (onchain.status !== "ACTIVE") return;
  await activateClaimRow(claim, onchain, {});
}

/**
 * Marks a claim RECLAIMED and credits the source bucket (idempotent). Safe to
 * call from the synchronous reclaim route, the cron reconciler and the inbound
 * webhook handler — the ledger's (CLAIM, claimId, CREDIT) key guarantees the
 * bucket is credited at most once.
 */
export async function markClaimReclaimed(
  claim: Claim,
  input: { txHash?: string | null; circleTransactionId?: string | null }
): Promise<Claim> {
  const updated = await prisma.claim.update({
    where: { id: claim.id },
    data: {
      status: "RECLAIMED",
      reclaimedAt: claim.reclaimedAt ?? new Date(),
      ...(input.txHash ? { reclaimTxHash: input.txHash } : {}),
    },
  });

  await creditBucketForClaimReturn(updated);

  const txHash = input.txHash ?? updated.reclaimTxHash;
  if (txHash) {
    const wallet = await prisma.wallet.findUnique({ where: { id: updated.walletId } });
    if (wallet) {
      await recordClaimReclaimInTx({
        claim: updated,
        wallet,
        txHash,
        circleTransactionId: input.circleTransactionId,
        claimContractAddress: getClaimContractAddress(),
      });
    }
  }

  return prisma.claim.findUniqueOrThrow({ where: { id: updated.id } });
}

/**
 * Reconciles one claim row with on-chain state without submitting any tx.
 * Returns the (possibly updated) row. Used by the cron reconciler and as a
 * defensive sync before reading public claim state.
 */
export async function reconcileClaimWithChain(claim: Claim): Promise<Claim> {
  const onchain = await readOnchainClaim(claim.claimId);

  if (onchain.status === "NONE") {
    return claim;
  }

  if (onchain.status === "ACTIVE") {
    if (claim.status === "ACTIVE" && claim.expiresAt.getTime() === onchain.expiresAt * 1000) {
      // Fully in sync — no writes on the hot read path.
      return claim;
    }
    // PENDING (normal resume), RECLAIMING (a reclaim attempt never landed) or
    // FAILED (the create call looked like it failed but the claim is live):
    // chain state wins and the row is activated.
    if (
      claim.status === "PENDING" ||
      claim.status === "ACTIVE" ||
      claim.status === "RECLAIMING" ||
      claim.status === "FAILED"
    ) {
      const reset =
        claim.status === "PENDING"
          ? claim
          : await prisma.claim.update({
              where: { id: claim.id },
              data: {
                status: "PENDING",
                claimMethod: null,
                claimedByAddress: null,
                claimTxHash: null,
                claimedAt: null,
                reclaimTxHash: null,
                reclaimedAt: null,
              },
            });
      return activateClaimRow(reset, onchain, {});
    }
    // Terminal local CLAIMED/RECLAIMED while chain says Active is impossible
    // for this non-upgradeable contract; never rewrite a settled history row.
    console.warn(
      `[claims] state mismatch for ${claim.claimId}: local ${claim.status}, chain ACTIVE — leaving local row untouched`
    );
    return claim;
  }

  if (onchain.status === "CLAIMED") {
    if (claim.status === "CLAIMED") {
      if (isSelfClaim(claim) && !claim.ledgerCreditedAt) {
        return creditSelfClaimReturn(claim);
      }
      return claim;
    }
    // Was this payout a self-claim (back to the org's own wallet)? We know
    // from the recorded recipient, or from an IN wallet row the inbound
    // webhook tagged with this claim's referenceId.
    let selfClaim = Boolean(claim.claimedByAddress) && isSelfClaim(claim);
    if (!selfClaim) {
      const returning = await prisma.onchainTransaction.findFirst({
        where: {
          walletId: claim.walletId,
          direction: "IN",
          referenceType: "CLAIM",
          referenceId: claim.claimId,
        },
        select: { id: true },
      });
      selfClaim = Boolean(returning);
    }
    const inferredMethod: ClaimMethod =
      claim.claimMethod ?? (onchain.emailHash !== ZERO_BYTES32 ? "EMAIL" : "LINK");
    const updated = await prisma.claim.update({
      where: { id: claim.id },
      data: {
        status: "CLAIMED",
        claimedAt: claim.claimedAt ?? new Date(),
        claimMethod: claim.claimMethod ?? inferredMethod,
        ...(selfClaim && !claim.claimedByAddress
          ? { claimedByAddress: claim.senderAddress }
          : {}),
        reclaimedAt: null,
        reclaimTxHash: null,
      },
    });
    if (selfClaim) return creditSelfClaimReturn(updated);
    return updated;
  }

  // onchain.status === "RECLAIMED"
  if (claim.status === "RECLAIMED" && claim.ledgerCreditedAt) return claim;
  return markClaimReclaimed(claim, {});
}
