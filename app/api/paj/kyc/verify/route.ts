// app/api/paj/kyc/verify/route.ts
// Confirms the WhatsApp OTP for the current user's active Paj KYC session.
// The session id comes from our encrypted server-side record, never from the
// client. OTP codes are never logged.

import { z } from "zod";
import { requireAuth } from "@/lib/auth/kyb-gate";
import { getClientIp } from "@/lib/http/clientIp";
import { checkRateLimit } from "@/lib/rateLimit";
import { verifyPajKycOtp } from "@/lib/paj/kyc";
import {
  pajKycErrorResponse,
  pajKycJson,
  pajRateLimitResponse,
} from "@/lib/paj/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const verifySchema = z.object({
  otp: z.string().trim().regex(/^\d{4,8}$/),
});

export async function POST(req: Request) {
  try {
    const { userId } = await requireAuth();
    const ip = getClientIp(req);

    const [userLimit, ipLimit] = await Promise.all([
      checkRateLimit(`paj-kyc-verify:user:${userId}`, 10, 10 * 60),
      checkRateLimit(`paj-kyc-verify:ip:${ip}`, 30, 10 * 60),
    ]);
    if (!userLimit.allowed) return pajRateLimitResponse(userLimit.resetSeconds);
    if (!ipLimit.allowed) return pajRateLimitResponse(ipLimit.resetSeconds);

    const body = await req.json().catch(() => null);
    const parsed = verifySchema.safeParse(body);
    if (!parsed.success) {
      return pajKycJson(
        { error: "Enter the code sent to your phone.", code: "KYC_INVALID_OTP" },
        400
      );
    }

    const verification = await verifyPajKycOtp(userId, parsed.data.otp);
    return pajKycJson({ verification });
  } catch (err) {
    return pajKycErrorResponse(err);
  }
}
