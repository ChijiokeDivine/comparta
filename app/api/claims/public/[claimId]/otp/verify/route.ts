// app/api/claims/public/[claimId]/otp/verify/route.ts
//
// Verifies the CLAIM_EMAIL OTP and returns a short-lived, claim-scoped token
// that authorizes the attester to sign an EmailClaim payout. The OTP itself
// is single-use (consumed here).

import { NextResponse } from "next/server";
import { z } from "zod";

import { verifyClaimOtpAndMintToken } from "@/lib/claims/claim";
import {
  enforcePublicRateLimit,
  claimErrorResponse,
  readJson,
} from "@/lib/claims/http";

export const dynamic = "force-dynamic";

const schema = z.object({
  email: z.string().min(3).max(254),
  code: z.string().trim().min(6).max(6),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ claimId: string }> }
) {
  try {
    const { claimId } = await params;

    const limited = await enforcePublicRateLimit(req, "otp-verify", 20, 10 * 60);
    if (limited) return limited;

    const parsed = schema.safeParse(await readJson(req));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Enter the 6-digit code from your email.", code: "INVALID_CODE" },
        { status: 400 }
      );
    }

    const result = await verifyClaimOtpAndMintToken({
      claimId,
      email: parsed.data.email,
      code: parsed.data.code,
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return claimErrorResponse(err, "claim otp verify");
  }
}
