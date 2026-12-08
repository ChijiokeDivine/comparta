// lib/admin/auth.ts
//
// Standalone admin-console authentication. Deliberately separate from the
// customer NextAuth setup: the admin is a single operator identity (not a
// Prisma User / Organization), so it cannot inherit a tenant session or be
// reached by a customer login. Access is gated by BOTH an IP allowlist and
// a signed, HttpOnly cookie.
//
// Credentials and the IP allowlist are environment-driven so more addresses
// can be added later without a code change:
//   ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_ALLOWED_IPS (comma-separated).

import { createHmac, timingSafeEqual } from "crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

export const ADMIN_COOKIE = "comparta_admin";
export const ADMIN_MAX_AGE_SECONDS = 60 * 60 * 8; // 8 hours

const DEFAULT_ADMIN_EMAIL = "tekdiverse@gmail.com";
const DEFAULT_ALLOWED_IPS = "127.0.0.1,::1,::ffff:127.0.0.1";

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

export function getAllowedIps(): string[] {
  return (process.env.ADMIN_ALLOWED_IPS ?? DEFAULT_ALLOWED_IPS)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeIp(ip: string): string {
  return ip.trim().replace(/^::ffff:/, "");
}

/** Best-effort client IP: proxy headers first, then loopback for local dev. */
export function getRequestIp(h: Headers): string {
  const forwarded = h.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return h.get("x-real-ip")?.trim() || "127.0.0.1";
}

export function isIpAllowed(ip: string): boolean {
  const candidate = normalizeIp(ip);
  return getAllowedIps().some((allowed) => normalizeIp(allowed) === candidate);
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

/** Guard for route handlers. Throws AdminAuthError on IP/session failure. */
export function assertAdminRequest(request: Request): void {
  const ip = getRequestIp(request.headers);
  if (!isIpAllowed(ip)) {
    throw new AdminAuthError(403, "This IP address is not allowed to access the admin console.");
  }
  const token = readCookie(request.headers.get("cookie"), ADMIN_COOKIE);
  if (!verifyAdminToken(token)) {
    throw new AdminAuthError(401, "Admin authentication required.");
  }
}

export type AdminAccess = "ok" | "ip" | "auth";

/** Guard for server components. Returns the reason instead of throwing. */
export async function checkAdminAccess(): Promise<AdminAccess> {
  const h = await headers();
  if (!isIpAllowed(getRequestIp(h))) return "ip";
  const store = await cookies();
  if (!verifyAdminToken(store.get(ADMIN_COOKIE)?.value)) return "auth";
  return "ok";
}

/** Layout helper: redirects unauthenticated operators to the login page. */
export async function requireAdminPage(): Promise<void> {
  const access = await checkAdminAccess();
  if (access === "ip") {
    throw new Error("ADMIN_IP_BLOCKED");
  }
  if (access === "auth") {
    redirect("/admin/login");
  }
}
