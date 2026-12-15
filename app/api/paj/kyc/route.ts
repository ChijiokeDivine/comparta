// app/api/paj/kyc/route.ts
//
// Current user's Paj Cash identity-verification status and the endpoint that
// starts a new verification session.
//
// Privacy invariants:
//   - The BVN/NIN in the POST body is validated, forwarded to Paj from this
//     server, and immediately dropped. It is never stored or logged.
//   - Error responses never echo the submitted values.
//   - Responses are no-store.

import { z } from "zod";
import { requireAuth } from "@/lib/auth/kyb-gate";
import { getClientIp } from "@/lib/http/clientIp";
import { checkRateLimit } from "@/lib/rateLimit";
import {
  getPajKycView,
  startPajKycVerification,
  syncPajKycFromPaj,
} from "@/lib/paj/kyc";
import {
  pajKycErrorResponse,
  pajKycJson,
  pajRateLimitResponse,
} from "@/lib/paj/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const startSchema = z.object({
  idType: z.enum(["BVN", "NIN"]),
  idNumber: z.string().trim().regex(/^\d{11}$/),
  consent: z.literal(true),
});

export async function GET(req: Request) {
  try {
    const { userId } = await requireAuth();
    const wantsRefresh = new URL(req.url).searchParams.get("refresh") === "1";

    if (!wantsRefresh) {
      return pajKycJson({ verification: await getPajKycView(userId) });
    }

    const limit = await checkRateLimit(`paj-kyc-refresh:user:${userId}`, 20, 10 * 60);
    if (!limit.allowed) return pajRateLimitResponse(limit.resetSeconds);

    return pajKycJson({ verification: await syncPajKycFromPaj(userId) });
  } catch (err) {
    return pajKycErrorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const { userId } = await requireAuth();
    const ip = getClientIp(req);

    const [userLimit, ipLimit] = await Promise.all([
      checkRateLimit(`paj-kyc-start:user:${userId}`, 5, 60 * 60),
      checkRateLimit(`paj-kyc-start:ip:${ip}`, 20, 60 * 60),
    ]);
    if (!userLimit.allowed) return pajRateLimitResponse(userLimit.resetSeconds);
    if (!ipLimit.allowed) return pajRateLimitResponse(ipLimit.resetSeconds);

    const body = await req.json().catch(() => null);
    const parsed = startSchema.safeParse(body);
    if (!parsed.success) {
      // Deliberately do not echo validation issues or submitted values.
      return pajKycJson(
        {
          error:
            "Enter a valid 11-digit BVN or NIN and accept the verification notice.",
          code: "KYC_INVALID_INPUT",
        },
        400
      );
    }

    const verification = await startPajKycVerification({
      userId,
      idType: parsed.data.idType,
      idNumber: parsed.data.idNumber,
      consent: parsed.data.consent,
    });
    return pajKycJson({ verification });
  } catch (err) {
    return pajKycErrorResponse(err);
  }
}
