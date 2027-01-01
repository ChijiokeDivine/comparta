// lib/claims/tokens.ts
//
// Short-lived HMAC tokens that prove "Comparta verified control of this
// email for this claim". Minted only after verifyOtp(CLAIM_EMAIL) succeeds,
// then presented to POST /api/claims/public/[claimId]/claim/email so the
// attester only signs EmailClaim authorizations for a verified recipient.
//
// Same stateless pattern as the password-reset tokens in lib/otp/service.ts:
// `${base64url(json)}.${hexHmac}` keyed from NEXTAUTH_SECRET with a
// domain-separated suffix.

import crypto from "node:crypto";

import { getEnv } from "@/lib/env";
import { normalizeEmail } from "./ids";

const CLAIM_EMAIL_TOKEN_TTL_MS = 15 * 60 * 1000;

interface ClaimEmailTokenPayload {
  v: 1;
  claimId: string;
  email: string;
  exp: number;
}

function secret(): string {
  const s = getEnv().NEXTAUTH_SECRET;
  if (!s) return "dev-claim-email-token-fallback-secret-change-me";
  return `${s}|claim-email-token-v1`;
}

function hmac(payloadB64: string): string {
  return crypto.createHmac("sha256", secret()).update(payloadB64).digest("hex");
}

export function mintClaimEmailToken(input: {
  claimId: string;
  email: string;
  ttlMs?: number;
}): { token: string; expiresAt: Date } {
  const exp = Date.now() + (input.ttlMs ?? CLAIM_EMAIL_TOKEN_TTL_MS);
  const payload: ClaimEmailTokenPayload = {
    v: 1,
    claimId: input.claimId.toLowerCase(),
    email: normalizeEmail(input.email),
    exp,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return {
    token: `${payloadB64}.${hmac(payloadB64)}`,
    expiresAt: new Date(exp),
  };
}

export function verifyClaimEmailToken(
  token: unknown
): { claimId: string; email: string; expiresAt: Date } | null {
  if (typeof token !== "string") return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0 || dot === token.length - 1) return null;
  const payloadB64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);

  const expected = hmac(payloadB64);
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return null;
  if (!crypto.timingSafeEqual(a, b)) return null;

  let payload: Partial<ClaimEmailTokenPayload>;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (
    payload.v !== 1 ||
    typeof payload.claimId !== "string" ||
    typeof payload.email !== "string" ||
    typeof payload.exp !== "number" ||
    payload.exp <= Date.now()
  ) {
    return null;
  }
  return {
    claimId: payload.claimId,
    email: payload.email,
    expiresAt: new Date(payload.exp),
  };
}
