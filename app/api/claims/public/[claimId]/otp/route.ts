// app/api/claims/public/[claimId]/otp/route.ts
//
// Sends a 6-digit CLAIM_EMAIL OTP to the email address the sender entered
// when creating this claim. Public + rate-limited; only succeeds when the
// email matches the claim's salted on-chain commitment.

import { NextResponse } from "next/server";
import { z } from "zod";

import { requestClaimOtp } from "@/lib/claims/claim";
import {
  enforcePublicRateLimit,
  claimErrorResponse,
  readJson,
} from "@/lib/claims/http";

export const dynamic = "force-dynamic";

const schema = z.object({
  email: z.string().min(3).max(254),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ claimId: string }> }
) {
  try {
    const { claimId } = await params;

    const limited = await enforcePublicRateLimit(req, "otp-send", 10, 10 * 60);
    if (limited) return limited;

    const parsed = schema.safeParse(await readJson(req));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Enter a valid email address.", code: "INVALID_EMAIL" },
        { status: 400 }
      );
    }

    const result = await requestClaimOtp({ claimId, email: parsed.data.email });
    return NextResponse.json(
      { ok: true, expiresInSeconds: result.expiresInSeconds, delivered: result.delivered },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return claimErrorResponse(err, "claim otp send");
  }
}
