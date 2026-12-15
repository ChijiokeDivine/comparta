// app/api/paj/kyc/resend/route.ts
// Requests a fresh WhatsApp OTP for the current user's active Paj KYC session.
// Paj enforces a 60-second cooldown and a daily cap; we also rate-limit here.

import { requireAuth } from "@/lib/auth/kyb-gate";
import { getClientIp } from "@/lib/http/clientIp";
import { checkRateLimit } from "@/lib/rateLimit";
import { resendPajKycOtp } from "@/lib/paj/kyc";
import {
  pajKycErrorResponse,
  pajKycJson,
  pajRateLimitResponse,
} from "@/lib/paj/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const { userId } = await requireAuth();
    const ip = getClientIp(req);

    const [userLimit, ipLimit] = await Promise.all([
      checkRateLimit(`paj-kyc-resend:user:${userId}`, 6, 60 * 60),
      checkRateLimit(`paj-kyc-resend:ip:${ip}`, 20, 60 * 60),
    ]);
    if (!userLimit.allowed) return pajRateLimitResponse(userLimit.resetSeconds);
    if (!ipLimit.allowed) return pajRateLimitResponse(ipLimit.resetSeconds);

    const verification = await resendPajKycOtp(userId);
    return pajKycJson({ verification });
  } catch (err) {
    return pajKycErrorResponse(err);
  }
}
