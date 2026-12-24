// lib/admin/auth.ts
//
// Standalone admin-console authentication. Deliberately separate from the
// customer NextAuth setup: the admin is a single operator identity (not a
// Prisma User / Organization), so it cannot inherit a tenant session or be
// reached by a customer login. Access is gated by a password + TOTP
// authenticator code at sign-in and a signed, HttpOnly cookie afterwards.
//
// Credentials and the TOTP secret are environment-driven so the operator can
// rotate them without a code change:
//   ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_TOTP_SECRET (base32, RFC 6238).

import { createHmac, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isValidTotpSecret, verifyTotp } from "./totp";

export const ADMIN_COOKIE = "comparta_admin";
export const ADMIN_MAX_AGE_SECONDS = 60 * 60 * 8; // 8 hours

const DEFAULT_ADMIN_EMAIL = "tekdiverse@gmail.com";

export class AdminAuthError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = "AdminAuthError";
  }
}

function sessionSecret(): string {
  return process.env.NEXTAUTH_SECRET ?? "comparta-admin-dev-secret";
}

export function getAdminEmail(): string {
  return (process.env.ADMIN_EMAIL ?? DEFAULT_ADMIN_EMAIL).trim().toLowerCase();
}

export function isTotpConfigured(): boolean {
  const secret = process.env.ADMIN_TOTP_SECRET;
  return typeof secret === "string" && isValidTotpSecret(secret);
}

export function verifyAdminTotp(code: string): boolean {
  const secret = process.env.ADMIN_TOTP_SECRET;
  if (!secret || !isValidTotpSecret(secret)) return false;
  return verifyTotp(code, secret);
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function verifyCredentials(email: string, password: string): boolean {
  const expectedEmail = getAdminEmail();
  const expectedPassword = process.env.ADMIN_PASSWORD ?? "";
  if (!expectedPassword) return false;
  return (
    safeEqual(email.trim().toLowerCase(), expectedEmail) &&
    safeEqual(password, expectedPassword)
  );
}

/** Signed token: base64url(payload) + "." + HMAC-SHA256 signature. */
export function createAdminToken(): string {
  const payload = Buffer.from(
    JSON.stringify({ email: getAdminEmail(), exp: Date.now() + ADMIN_MAX_AGE_SECONDS * 1000 })
  ).toString("base64url");
  const signature = createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyAdminToken(token: string | undefined | null): boolean {
  if (!token) return false;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return false;

  const expected = createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: number };
    return typeof data.exp === "number" && data.exp > Date.now();
  } catch {
    return false;
  }
}

function readCookie(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

/** Guard for route handlers. Throws AdminAuthError when the cookie is invalid. */
export function assertAdminRequest(request: Request): void {
  const token = readCookie(request.headers.get("cookie"), ADMIN_COOKIE);
  if (!verifyAdminToken(token)) {
    throw new AdminAuthError(401, "Admin authentication required.");
  }
}

export type AdminAccess = "ok" | "auth";

/** Guard for server components. Returns the reason instead of throwing. */
export async function checkAdminAccess(): Promise<AdminAccess> {
  const store = await cookies();
  if (!verifyAdminToken(store.get(ADMIN_COOKIE)?.value)) return "auth";
  return "ok";
}

/** Layout helper: redirects unauthenticated operators to the login page. */
export async function requireAdminPage(): Promise<void> {
  const access = await checkAdminAccess();
  if (access === "auth") {
    redirect("/admin/login");
  }
}
