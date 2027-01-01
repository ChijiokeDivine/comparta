// app/api/claims/public/[claimId]/route.ts
//
// Public claim state for the /claim/[claimId] page. Unauthenticated by
// design: the claimId is an unguessable hash, and nothing returned here is
// secret (the link private key only ever lives in the URL fragment in the
// recipient's browser). Never returns the recipient email, emailSalt or
// emailHash.

import { NextResponse } from "next/server";

import { getPublicClaimView } from "@/lib/claims/claim";
import { enforcePublicRateLimit, claimErrorResponse } from "@/lib/claims/http";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ claimId: string }> }
) {
  try {
    const { claimId } = await params;
    const limited = await enforcePublicRateLimit(req, "view", 90, 60, claimId.slice(0, 12));
    if (limited) return limited;

    const view = await getPublicClaimView(claimId);
    if (!view) {
      return NextResponse.json(
        { error: "This claim link isn't valid.", code: "NOT_FOUND" },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { claim: view },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return claimErrorResponse(err, "public view");
  }
}
