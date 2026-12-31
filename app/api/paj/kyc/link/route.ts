// app/api/paj/kyc/link/route.ts
//
// Creates a Paj Compliance hosted verification link so a user can complete (or
// restart) identity verification with a different Nigerian phone number when
// they no longer have the phone on their BVN/NIN record. The direct KYC session
// API has no phone override, so this hosted page is the supported path.
//
// The link URL is treated like a password: returned once to the user and
// never logged or stored.

import { z } from "zod";
import { requireAuth } from "@/lib/auth/kyb-gate";
import { getClientIp } from "@/lib/http/clientIp";
import { checkRateLimit } from "@/lib/rateLimit";
import { createPajKycPhoneChangeLink } from "@/lib/paj/kyc";
import {
  pajKycErrorResponse,
  pajKycJson,
  pajRateLimitResponse,
} from "@/lib/paj/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const linkSchema = z.object({
  returnTo: z.string().max(512).optional(),
});

export async function POST(req: Request) {
  try {
    const { userId } = await requireAuth();
    const ip = getClientIp(req);

    const [userLimit, ipLimit] = await Promise.all([
      checkRateLimit(`paj-kyc-link:user:${userId}`, 10, 60 * 60),
      checkRateLimit(`paj-kyc-link:ip:${ip}`, 30, 60 * 60),
    ]);
    if (!userLimit.allowed) return pajRateLimitResponse(userLimit.resetSeconds);
    if (!ipLimit.allowed) return pajRateLimitResponse(ipLimit.resetSeconds);

    const body = await req.json().catch(() => null);
    const parsed = linkSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return pajKycJson(
        {
          error: "Couldn't open the phone-number change page. Please try again.",
          code: "KYC_INVALID_INPUT",
        },
        400
      );
    }

    const link = await createPajKycPhoneChangeLink({
      userId,
      returnTo: parsed.data.returnTo,
    });
    return pajKycJson({ link });
  } catch (err) {
    return pajKycErrorResponse(err);
  }
}
