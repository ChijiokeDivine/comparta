// app/api/claims/[id]/reclaim/route.ts
//
// Org-authenticated reclaim of an expired claim. `id` may be the local Claim
// id or the on-chain claimId. Only the owning org can trigger it, the claim
// must be past its fixed 7-day expiry, and the USDC always returns to the
// org's wallet (the contract pays the original sender). Credits the source
// bucket once the reclaim is confirmed on-chain.

import { NextResponse } from "next/server";

import { prisma } from "@/lib/db/prisma";
import {
  requireApprovedOrg,
  UnauthenticatedError,
  KybNotApprovedError,
} from "@/lib/auth/kyb-gate";
import { ClaimError, claimErrorStatus } from "@/lib/claims/errors";
import { reclaimClaim, RECLAIM_IN_FLIGHT_MS } from "@/lib/claims/reclaim";
import { reconcileClaimWithChain } from "@/lib/claims/lifecycle";
import { serializeClaim } from "@/lib/claims/serialize";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { orgId } = await requireApprovedOrg();
    const { id } = await params;

    let claim = await prisma.claim.findFirst({
      where: {
        orgId,
        OR: [{ id }, { claimId: id.toLowerCase() }],
      },
      include: { fromLedgerAccount: { select: { name: true } } },
    });
    if (!claim) {
      return NextResponse.json({ error: "Claim not found." }, { status: 404 });
    }

    if (claim.status === "RECLAIMED") {
      return NextResponse.json({ claim: serializeClaim(claim) });
    }
    if (claim.status === "CLAIMED") {
      throw new ClaimError("This claim has already been claimed.", "ALREADY_CLAIMED");
    }

    if (
      claim.status === "RECLAIMING" &&
      Date.now() - claim.updatedAt.getTime() < RECLAIM_IN_FLIGHT_MS
    ) {
      throw new ClaimError(
        "A reclaim for this claim is already being processed. Check again in a minute.",
        "ALREADY_IN_FLIGHT"
      );
    }

    if (claim.status === "PENDING" || claim.status === "FAILED") {
      // A claim that actually funded on-chain must be activated (and the
      // bucket debited) before we can return the funds to it.
      try {
        await reconcileClaimWithChain(claim);
      } catch (err) {
        console.error(`[claims] reconcile before reclaim failed for ${claim.claimId}`, err);
      }
      claim =
        (await prisma.claim.findFirst({
          where: { orgId, id: claim.id },
          include: { fromLedgerAccount: { select: { name: true } } },
        })) ?? claim;
      if (claim.status === "RECLAIMED") {
        return NextResponse.json({ claim: serializeClaim(claim) });
      }
      if (claim.status === "CLAIMED") {
        throw new ClaimError("This claim has already been claimed.", "ALREADY_CLAIMED");
      }
    }

    if (claim.status === "ACTIVE" && claim.expiresAt.getTime() > Date.now()) {
      throw new ClaimError(
        "This claim can't be reclaimed until its 7-day expiry passes.",
        "NOT_EXPIRED"
      );
    }

    const updated = await reclaimClaim(claim);
    const full = await prisma.claim.findUniqueOrThrow({
      where: { id: updated.id },
      include: { fromLedgerAccount: { select: { name: true } } },
    });
    return NextResponse.json({ claim: serializeClaim(full) });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof KybNotApprovedError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof ClaimError) {
      const status = claimErrorStatus(err.code);
      if (status >= 500) {
        console.error(`[claims] reclaim failed (${err.code})`, err.cause ?? err);
      }
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }
    console.error("[claims] reclaim failed", err);
    return NextResponse.json({ error: "Failed to reclaim claim" }, { status: 500 });
  }
}
