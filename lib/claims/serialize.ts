// lib/claims/serialize.ts
//
// Wire shape for org-facing claim APIs (GET /api/claims, create, reclaim,
// internal reconciliation). Never includes the link private key (it isn't
// stored) or the email salt / email hash.

import { toDecimalString } from "@/lib/circle/amount";
import type { Claim } from "@/app/generated/prisma/client";

export function serializeClaim(
  claim: Claim & { fromLedgerAccount?: { name: string } | null }
) {
  const now = Date.now();
  return {
    id: claim.id,
    claimId: claim.claimId,
    recipientEmail: claim.recipientEmail,
    amount: toDecimalString(claim.amount),
    status: claim.status,
    claimMethod: claim.claimMethod,
    memo: claim.memo,
    fromLedgerAccountId: claim.fromLedgerAccountId,
    bucketName: claim.fromLedgerAccount?.name ?? null,
    senderAddress: claim.senderAddress,
    contractAddress: claim.contractAddress,
    linkKeyAddress: claim.linkKeyAddress,
    createdAt: claim.createdAt.toISOString(),
    expiresAt: claim.expiresAt.toISOString(),
    approveTxHash: claim.approveTxHash,
    createTxHash: claim.createTxHash,
    claimTxHash: claim.claimTxHash,
    claimedByAddress: claim.claimedByAddress,
    claimedAt: claim.claimedAt ? claim.claimedAt.toISOString() : null,
    reclaimTxHash: claim.reclaimTxHash,
    reclaimedAt: claim.reclaimedAt ? claim.reclaimedAt.toISOString() : null,
    /** True when the sender can reclaim now (expired and still active). */
    reclaimable:
      claim.status === "ACTIVE" && claim.expiresAt.getTime() <= now,
    /** True while a claim is funded/live (not yet settled or reclaimed). */
    claimable:
      claim.status === "ACTIVE" && claim.expiresAt.getTime() > now,
  };
}

export type SerializedClaim = ReturnType<typeof serializeClaim>;

/** Client IP used for public-endpoint rate limiting. */
export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}
