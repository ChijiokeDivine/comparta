// lib/paj/http.ts
//
// One error → HTTP response mapper for every /api/paj route. Keeps the
// route files small and makes Paj's failures consistent.

import { NextResponse } from "next/server";
import { UnauthenticatedError } from "@/lib/auth/kyb-gate";
import { PajApiError } from "./client";
import { PajKycError } from "./kyc";
import { PajServiceError } from "./service";
import { isPajNetworkSupported } from "./config";

const NO_STORE = { "Cache-Control": "no-store" };

export function pajErrorResponse(err: unknown): NextResponse {
  if (err instanceof UnauthenticatedError) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (err instanceof PajServiceError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }
  if (err instanceof PajApiError) {
    if (!isPajNetworkSupported()) {
      return NextResponse.json(
        { error: "Bank transfers are only available on mainnet.", code: "PAJ_UNAVAILABLE" },
        { status: 422 }
      );
    }
    console.error("[paj] upstream request failed", {
      status: err.status,
      message: err.message,
    });
    return NextResponse.json(
      {
        error:
          err.status === 401
            ? "Paj rejected our API credentials."
            : err.message,
        code: "PAJ_UPSTREAM_ERROR",
      },
      { status: 502 }
    );
  }
  console.error("[paj] unexpected failure", err);
  return NextResponse.json(
    { error: "Bank transfer failed. Please try again." },
    { status: 500 }
  );
}

/** JSON response for KYC routes: never cached by browsers or proxies. */
export function pajKycJson(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: { ...NO_STORE, ...extraHeaders },
  });
}

/** Sanitized error mapper for the sensitive KYC endpoints. */
export function pajKycErrorResponse(err: unknown): NextResponse {
  if (err instanceof UnauthenticatedError) {
    return pajKycJson({ error: "Unauthorized" }, 401);
  }
  if (err instanceof PajKycError) {
    return pajKycJson({ error: err.message, code: err.code }, err.status);
  }
  if (err instanceof PajApiError) {
    if (!isPajNetworkSupported()) {
      return pajKycJson(
        { error: "Bank transfers are only available on mainnet.", code: "PAJ_UNAVAILABLE" },
        422
      );
    }
    // Never log the upstream message/payload on KYC routes — it relates to a
    // BVN/NIN verification session. Status code only.
    console.error("[paj/kyc] upstream request failed", { status: err.status });
    return pajKycJson(
      {
        error:
          err.status === 401
            ? "Paj rejected our verification credentials."
            : "The verification service is unavailable right now. Please try again.",
        code: "KYC_UPSTREAM_ERROR",
      },
      502
    );
  }
  console.error("[paj/kyc] unexpected failure");
  return pajKycJson(
    { error: "Verification failed. Please try again.", code: "KYC_ERROR" },
    500
  );
}

export function pajRateLimitResponse(resetSeconds: number): NextResponse {
  const wait = Math.max(1, Math.ceil(resetSeconds));
  return pajKycJson(
    {
      error: `Too many verification requests. Try again in ${wait} second${wait === 1 ? "" : "s"}.`,
      code: "RATE_LIMITED",
    },
    429,
    { "Retry-After": String(wait) }
  );
}
