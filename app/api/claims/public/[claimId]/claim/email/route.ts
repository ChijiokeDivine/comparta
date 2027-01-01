// app/api/claims/public/[claimId]/claim/email/route.ts
//
// Settles a claim after email ownership was proven: the body carries the
// claim-scoped token from /otp/verify plus the recipient's chosen payout
// wallet address. Comparta signs EmailClaim with the on-chain attester and
// relays claimWithEmail, so the recipient needs no wallet or gas.

import { NextResponse } from "next/server";
import { z } from "zod";

import { claimWithEmail } from "@/lib/claims/claim";
import {
  enforcePublicRateLimit,
  claimErrorResponse,
  readJson,
} from "@/lib/claims/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({
  token: z.string().min(10).max(2000),
  recipient: z.string().min(1).max(128),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ claimId: string }> }
) {
  try {
    const { claimId } = await params;

    const limited = await enforcePublicRateLimit(req, "claim-email", 20, 10 * 60, claimId.slice(0, 12));
    if (limited) return limited;

    const parsed = schema.safeParse(await readJson(req));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Enter a valid payout wallet address.", code: "INVALID_RECIPIENT" },
        { status: 400 }
      );
    }

    const result = await claimWithEmail({
      claimId,
      token: parsed.data.token,
      recipient: parsed.data.recipient,
    });
    return NextResponse.json(
      { ok: true, result },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return claimErrorResponse(err, "claim email settlement");
  }
}
