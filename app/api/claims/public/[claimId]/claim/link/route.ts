// app/api/claims/public/[claimId]/claim/link/route.ts
//
// Settles a claim with an EIP-712 LinkClaim signature produced in the
// recipient's browser from the ephemeral private key in the URL fragment.
// Comparta verifies the signature recovers the claim's on-chain link key,
// then relays claimWithLink(claimId, recipient, signature) so the recipient
// pays no gas.

import { NextResponse } from "next/server";
import { z } from "zod";

import { claimWithLink } from "@/lib/claims/claim";
import {
  enforcePublicRateLimit,
  claimErrorResponse,
  readJson,
} from "@/lib/claims/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({
  recipient: z.string().min(1).max(128),
  signature: z.string().min(1).max(400),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ claimId: string }> }
) {
  try {
    const { claimId } = await params;

    const limited = await enforcePublicRateLimit(req, "claim-link", 20, 10 * 60, claimId.slice(0, 12));
    if (limited) return limited;

    const parsed = schema.safeParse(await readJson(req));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Enter a valid payout wallet address.", code: "INVALID_RECIPIENT" },
        { status: 400 }
      );
    }

    const result = await claimWithLink({
      claimId,
      recipient: parsed.data.recipient,
      signature: parsed.data.signature,
    });
    return NextResponse.json(
      { ok: true, result },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return claimErrorResponse(err, "claim link settlement");
  }
}
