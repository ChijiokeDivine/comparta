// lib/claims/reclaim.ts
//
// Returns expired escrows to the sending org. The contract lets anyone call
// reclaim(claimId) once expiresAt has passed, and it always pays the original
// sender — so the relayer submits it and the org gets its USDC back without
// needing gas or a connected wallet.
//
// Two entry points share reclaimClaim():
//   - the org-authenticated "Reclaim" action (app/api/claims/[id]/reclaim)
//   - the internal cron reconciler (lib/claims/reclaim.ts#reconcileClaims),
//     which also finishes claims whose activation/settlement landed outside
//     the request that started them.
//
// Bookkeeping order of operations is always "chain first, then ledger":
// the source bucket is only credited after the reclaim transaction is
// confirmed (or chain state already says Reclaimed), and every ledger write
// is idempotent on (CLAIM, claimId, direction).

import { prisma } from "@/lib/db/prisma";
import type { Claim, ClaimStatus } from "@/app/generated/prisma/client";
import {
  relayClaimTransaction,
  readOnchainClaim,
  getClaimContractAddress,
} from "./contract";
import {
  markClaimReclaimed,
  reconcileClaimWithChain,
  repairActiveClaimAccounting,
  repairSelfClaimReturn,
} from "./lifecycle";
import { recordClaimReclaimInTx } from "./accounting";
import { PENDING_FAIL_AFTER_MS, sendClaimRecoveryEmail } from "./create";
import { getAppUrl } from "@/lib/campaigns/service";
import { ClaimError } from "./errors";

/** A RECLAIMING row younger than this is presumed to have a live in-flight tx. */
export const RECLAIM_IN_FLIGHT_MS = 5 * 60 * 1000;
/** Minimum age before the reconciler touches a PENDING claim. */
const PENDING_RECONCILE_AFTER_MS = 20 * 1000;

/**
 * Reclaims one expired claim. Idempotent-ish: returns the row untouched when
 * it is already RECLAIMED, throws NOT_EXPIRED / ALREADY_CLAIMED / NOT_FOUND
 * otherwise. Concurrent callers are serialized through the RECLAIMING state.
 */
export async function reclaimClaim(claimOrId: Claim | string): Promise<Claim> {
  let claim: Claim | null =
    typeof claimOrId === "string"
      ? await prisma.claim.findUnique({ where: { id: claimOrId } })
      : claimOrId;
  if (!claim) throw new ClaimError("Claim not found.", "NOT_FOUND");

  if (claim.status === "CLAIMED") {
    throw new ClaimError("This claim has already been claimed.", "ALREADY_CLAIMED");
  }
  if (claim.status === "RECLAIMED") {
    return claim;
  }

  const onchain = await readOnchainClaim(claim.claimId);

  if (onchain.status === "NONE") {
    if (claim.status !== "FAILED") {
      await prisma.claim
        .updateMany({
          where: { id: claim.id, status: { in: ["PENDING", "ACTIVE", "RECLAIMING"] } },
          data: { status: "FAILED" },
        })
        .catch(() => {});
    }
    throw new ClaimError("This claim was never funded on-chain.", "NOT_FOUND");
  }

  if (onchain.status === "CLAIMED") {
    await reconcileClaimWithChain(claim);
    throw new ClaimError("This claim has already been claimed.", "ALREADY_CLAIMED");
  }

  if (onchain.status === "RECLAIMED") {
    // Already settled on-chain (by an earlier attempt or a third party).
    return markClaimReclaimed(claim, { txHash: claim.reclaimTxHash ?? null });
  }

  // onchain ACTIVE
  const expiresAtMs = onchain.expiresAt * 1000;
  if (Date.now() < expiresAtMs) {
    throw new ClaimError(
      "This claim can't be reclaimed until its 7-day expiry passes.",
      "NOT_EXPIRED"
    );
  }

  // The bucket must have been debited for the funding before we can credit it
  // back. Reconcile from chain if the local row never reached ACTIVE. If the
  // chain says ACTIVE but local says CLAIMED/RECLAIMED (impossible with this
  // non-upgradeable contract) we refuse to topple terminal history.
  if (claim.status === "PENDING" || claim.status === "FAILED") {
    await reconcileClaimWithChain(claim);
    claim = await prisma.claim.findUniqueOrThrow({ where: { id: claim.id } });
    if (claim.status !== "ACTIVE" && claim.status !== "RECLAIMING") {
      throw new ClaimError(
        "This claim isn't ready to be reclaimed yet.",
        "NOT_ACTIVE"
      );
    }
  }
  if (claim.status !== "ACTIVE" && claim.status !== "RECLAIMING") {
    throw new ClaimError(
      "This claim isn't ready to be reclaimed yet.",
      "NOT_ACTIVE"
    );
  }

  // Claim the right to submit the reclaim tx.
  const staleCutoff = new Date(Date.now() - RECLAIM_IN_FLIGHT_MS);
  const locked = await prisma.claim.updateMany({
    where: {
      id: claim.id,
      OR: [
        { status: { in: ["ACTIVE", "PENDING", "FAILED"] } },
        { status: "RECLAIMING", updatedAt: { lt: staleCutoff } },
      ],
    },
    data: { status: "RECLAIMING", expiresAt: new Date(expiresAtMs) },
  });
  if (locked.count === 0) {
    const fresh = await prisma.claim.findUniqueOrThrow({ where: { id: claim.id } });
    if (fresh.status === "RECLAIMED") return fresh;
    if (fresh.status === "CLAIMED") {
      throw new ClaimError("This claim has already been claimed.", "ALREADY_CLAIMED");
    }
    throw new ClaimError(
      "A reclaim for this claim is already being processed. Check again in a minute.",
      "ALREADY_IN_FLIGHT"
    );
  }
  claim = await prisma.claim.findUniqueOrThrow({ where: { id: claim.id } });

  try {
    const { txHash } = await relayClaimTransaction((contract) =>
      contract.reclaim(claim.claimId)
    );
    return await markClaimReclaimed(claim, { txHash, circleTransactionId: null });
  } catch (err) {
    const after = await readOnchainClaim(claim.claimId).catch(() => null);

    if (after?.status === "RECLAIMED") {
      return markClaimReclaimed(claim, { txHash: null });
    }
    if (after?.status === "CLAIMED") {
      await reconcileClaimWithChain(claim).catch(() => {});
      throw new ClaimError("This claim was already claimed before it expired.", "ALREADY_CLAIMED");
    }

    // Transaction did not land. Release the lock so it can be retried, and
    // keep the ledger debit repair intact.
    await prisma.claim
      .updateMany({
        where: { id: claim.id, status: "RECLAIMING" },
        data: { status: "ACTIVE" },
      })
      .catch((resetErr) => {
        console.error(`[claims] could not reset RECLAIMING claim ${claim.claimId}`, resetErr);
      });

    if (after?.status === "ACTIVE" && Date.now() < after.expiresAt * 1000) {
      throw new ClaimError(
        "This claim can't be reclaimed until its 7-day expiry passes.",
        "NOT_EXPIRED"
      );
    }
    if (err instanceof ClaimError) throw err;
    console.error(`[claims] reclaim failed for ${claim.claimId}`, err);
    throw new ClaimError(
      "The reclaim transaction couldn't be submitted. Please try again.",
      "PROVIDER_ERROR",
      err
    );
  }
}

export interface ClaimReconcileStats {
  pendingChecked: number;
  pendingActivated: number;
  pendingFailed: number;
  reclaimableFound: number;
  reclaimed: number;
  selfClaimsCredited: number;
  errors: number;
}

/**
 * Cron reconciler:
 *   1. Resolve PENDING rows against chain state (activation after a Circle
 *      timeout, or failure after the grace period).
 *   2. Repair accounting for ACTIVE rows (idempotent debit/OUT tx).
 *   3. Submit reclaims for expired ACTIVE rows and retry stale RECLAIMING.
 *   4. Advance rows whose chain state changed asynchronously (CLAIMED /
 *      RECLAIMED).
 *
 * Never throws for one bad row; logs and continues.
 */
export async function reconcileClaims(
  opts: { now?: Date; batchSize?: number } = {}
): Promise<ClaimReconcileStats> {
  const now = opts.now ?? new Date();
  const batchSize = opts.batchSize ?? 25;
  const nowMs = now.getTime();
  const stats: ClaimReconcileStats = {
    pendingChecked: 0,
    pendingActivated: 0,
    pendingFailed: 0,
    reclaimableFound: 0,
    reclaimed: 0,
    selfClaimsCredited: 0,
    errors: 0,
  };

  // 1. PENDING rows
  const pending = await prisma.claim.findMany({
    where: {
      status: "PENDING",
      updatedAt: { lt: new Date(nowMs - PENDING_RECONCILE_AFTER_MS) },
    },
    include: { organization: { select: { legalName: true } } },
    orderBy: { createdAt: "asc" },
    take: batchSize,
  });
  for (const row of pending) {
    stats.pendingChecked++;
    try {
      const onchain = await readOnchainClaim(row.claimId);
      if (onchain.status === "NONE") {
        if (nowMs - row.createdAt.getTime() > PENDING_FAIL_AFTER_MS) {
          // Only fail if no attempt is currently within the in-flight grace.
          const res = await prisma.claim.updateMany({
            where: { id: row.id, status: "PENDING" },
            data: { status: "FAILED" },
          });
          if (res.count > 0) stats.pendingFailed++;
        }
        continue;
      }
      const before = row.status;
      const after = await reconcileClaimWithChain(row);
      if (before === "PENDING" && after.status !== "PENDING") stats.pendingActivated++;
      if (before === "PENDING" && after.status === "ACTIVE") {
        // The original request timed out before sending the claim email (and
        // the ephemeral link private key was never stored), so send the
        // recovery email pointing at the claim page's verified-email path.
        const sent = await sendClaimRecoveryEmail(
          after,
          row.organization.legalName,
          getAppUrl()
        ).catch((err) => {
          console.error(`[claims] recovery email failed for ${row.claimId}`, err);
          return false;
        });
        console.log(
          `[claims] activated pending claim ${row.claimId}; recovery email ${sent ? "sent" : "not sent"}`
        );
      }
    } catch (err) {
      stats.errors++;
      console.error(`[claims] reconcile pending ${row.claimId} failed`, err);
    }
  }

  // 2+3. ACTIVE rows: repair accounting on a small rolling slice, reclaim
  // expired ones. (ACTIVE rows are normally already booked by create.ts, so
  // the repair is just a safety net.)
  const active = await prisma.claim.findMany({
    where: { status: "ACTIVE" },
    orderBy: { expiresAt: "asc" },
    take: batchSize,
  });
  for (const row of active) {
    try {
      if (row.expiresAt.getTime() <= nowMs) {
        stats.reclaimableFound++;
        await reclaimClaim(row);
        stats.reclaimed++;
      } else if (row.attempts > 0) {
        // Cheap repair: recordEntry is idempotent; only runs for rows that
        // went through create.ts (attempts > 0).
        await repairActiveClaimAccounting(row);
      }
    } catch (err) {
      if (err instanceof ClaimError && err.code === "ALREADY_IN_FLIGHT") continue;
      if (err instanceof ClaimError && (err.code === "ALREADY_CLAIMED" || err.code === "ALREADY_RECLAIMED")) {
        continue;
      }
      stats.errors++;
      console.error(`[claims] reconcile active ${row.claimId} failed`, err);
    }
  }

  // Stale RECLAIMING rows (previous worker crashed mid-reclaim)
  const staleReclaiming = await prisma.claim.findMany({
    where: {
      status: "RECLAIMING",
      updatedAt: { lt: new Date(nowMs - RECLAIM_IN_FLIGHT_MS) },
    },
    orderBy: { expiresAt: "asc" },
    take: batchSize,
  });
  for (const row of staleReclaiming) {
    try {
      const fresh = await prisma.claim.findUnique({ where: { id: row.id } });
      if (!fresh || fresh.status !== "RECLAIMING") continue;
      const onchain = await readOnchainClaim(fresh.claimId);
      if (onchain.status === "RECLAIMED") {
        await markClaimReclaimed(fresh, { txHash: null });
        stats.reclaimed++;
      } else if (onchain.status === "CLAIMED") {
        await reconcileClaimWithChain(fresh);
      } else if (onchain.status === "ACTIVE") {
        await prisma.claim.updateMany({
          where: { id: fresh.id, status: "RECLAIMING" },
          data: { status: "ACTIVE" },
        });
        if (nowMs >= onchain.expiresAt * 1000) {
          stats.reclaimableFound++;
          await reclaimClaim(fresh);
          stats.reclaimed++;
        }
      } else if (onchain.status === "NONE") {
        await prisma.claim.updateMany({
          where: { id: fresh.id, status: "RECLAIMING" },
          data: { status: "FAILED" },
        });
      }
    } catch (err) {
      if (err instanceof ClaimError && err.code === "ALREADY_IN_FLIGHT") continue;
      stats.errors++;
      console.error(`[claims] reconcile reclaiming ${row.claimId} failed`, err);
    }
  }

  // 3b. RECLAIMED rows whose bucket credit / IN transaction didn't finish
  // (e.g. a transient ledger failure after the reclaim tx landed).
  const uncredited = await prisma.claim.findMany({
    where: { status: "RECLAIMED", ledgerCreditedAt: null },
    orderBy: { reclaimedAt: "asc" },
    take: batchSize,
  });
  for (const row of uncredited) {
    try {
      await markClaimReclaimed(row, { txHash: row.reclaimTxHash ?? null });
    } catch (err) {
      stats.errors++;
      console.error(`[claims] credit retry failed for reclaimed claim ${row.claimId}`, err);
    }
  }

  // 3c. Self-claimed rows (payout sent back to the org's own wallet) whose
  // source-bucket credit / wallet IN row didn't land. Matched case-insensitively
  // in SQL so it works for rows created before the self-claim handling existed.
  const uncreditedSelf = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "claims"
    WHERE "status" = 'CLAIMED'
      AND "ledgerCreditedAt" IS NULL
      AND "claimedByAddress" IS NOT NULL
      AND lower("claimedByAddress") = lower("senderAddress")
    ORDER BY "claimedAt" ASC
    LIMIT ${batchSize}
  `;
  for (const { id } of uncreditedSelf) {
    try {
      const row = await prisma.claim.findUnique({ where: { id } });
      if (!row) continue;
      const repaired = await repairSelfClaimReturn(row);
      if (repaired) stats.selfClaimsCredited++;
    } catch (err) {
      stats.errors++;
      console.error(`[claims] self-claim credit retry failed for claim row ${id}`, err);
    }
  }

  // 4. Safety net: ACTIVE local rows that chain says are already settled.
  // (The public GET reconciles lazily too; this catches claims nobody opens.)
  const recentlyActive = await prisma.claim.findMany({
    where: { status: "ACTIVE" },
    orderBy: { updatedAt: "asc" },
    take: 5,
  });
  for (const row of recentlyActive) {
    try {
      const onchain = await readOnchainClaim(row.claimId);
      if (onchain.status === "CLAIMED" || onchain.status === "RECLAIMED" || onchain.status === "NONE") {
        const updated = await reconcileClaimWithChain(row);
        if (updated.status === "RECLAIMED") stats.reclaimed++;
      }
    } catch (err) {
      stats.errors++;
      console.error(`[claims] reconcile settlement ${row.claimId} failed`, err);
    }
  }

  return stats;
}

/** Helper for the reclaim route: claim statuses that may be reclaimable. */
export function isReclaimCandidate(status: ClaimStatus): boolean {
  return status === "ACTIVE" || status === "RECLAIMING" || status === "PENDING";
}

/** Exposed for tests / callers that need the snapshot contract address. */
export function claimContractSnapshot(claim: Claim): string {
  return claim.contractAddress ?? getClaimContractAddress();
}

// re-export for the webhook / tests that need the same reference convention
export { recordClaimReclaimInTx };
