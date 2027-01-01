// lib/claims/http.ts
//
// Shared HTTP helpers for the public (unauthenticated) claim endpoints
// under app/api/claims/public/[claimId]/*.

import { NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/rateLimit";
import { ClaimError, claimErrorStatus } from "./errors";
import { clientIp } from "./serialize";

/** Returns a 429 response when the caller is over the limit, else null. */
export async function enforcePublicRateLimit(
  req: Request,
  bucket: string,
  limit: number,
  windowSeconds: number,
  extraKey = ""
): Promise<NextResponse | null> {
  const ip = clientIp(req);
  const key = `claims:${bucket}:${ip}${extraKey ? `:${extraKey}` : ""}`;
  try {
    const result = await checkRateLimit(key, limit, windowSeconds);
    if (!result.allowed) {
      return NextResponse.json(
        {
          error: "Too many requests. Please wait a moment and try again.",
          code: "RATE_LIMITED",
        },
        {
          status: 429,
          headers: { "Retry-After": String(Math.max(1, result.resetSeconds)) },
        }
      );
    }
  } catch (err) {
    // Rate limiting is best-effort; never block a legitimate claim because
    // Redis is unhappy.
    console.warn("[claims] rate limit check failed", err);
  }
  return null;
}

export function claimErrorResponse(err: unknown, logLabel: string): NextResponse {
  if (err instanceof ClaimError) {
    const status = claimErrorStatus(err.code);
    if (status >= 500) {
      console.error(`[claims] ${logLabel} failed (${err.code})`, err.cause ?? err);
    }
    return NextResponse.json({ error: err.message, code: err.code }, { status });
  }
  console.error(`[claims] ${logLabel} failed`, err);
  return NextResponse.json(
    { error: "Something went wrong. Please try again.", code: "PROVIDER_ERROR" },
    { status: 500 }
  );
}

export async function readJson(req: Request): Promise<unknown> {
  return req.json().catch(() => null);
}
