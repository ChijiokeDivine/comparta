// lib/admin/totp.ts
//
// Minimal RFC 6238 TOTP implementation (HMAC-SHA1, 30-second steps, 6 digits)
// for the standalone admin console. Kept dependency-free so it works anywhere
// Node crypto is available, including route handlers and unit tests.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_WINDOW_STEPS = 1;
export const TOTP_ISSUER = "Comparta Admin";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function normalizeBase32Secret(secret: string): string {
  return secret.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
}

export function decodeBase32(secret: string): Buffer {
  const normalized = normalizeBase32Secret(secret);
  if (!normalized) throw new Error("TOTP secret is empty.");

  const bytes: number[] = [];
  let buffer = 0;
  let bitsLeft = 0;

  for (const char of normalized) {
    const value = BASE32_ALPHABET.indexOf(char);
    if (value === -1) throw new Error("TOTP secret is not valid base32.");
    buffer = (buffer << 5) | value;
    bitsLeft += 5;
    if (bitsLeft >= 8) {
      bitsLeft -= 8;
      bytes.push((buffer >>> bitsLeft) & 0xff);
    }
  }

  if (bytes.length === 0) throw new Error("TOTP secret is too short.");
  return Buffer.from(bytes);
}

export function encodeBase32(bytes: Uint8Array): string {
  let output = "";
  let buffer = 0;
  let bitsLeft = 0;

  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bitsLeft += 8;
    while (bitsLeft >= 5) {
      bitsLeft -= 5;
      output += BASE32_ALPHABET[(buffer >>> bitsLeft) & 31];
    }
  }

  if (bitsLeft > 0) {
    output += BASE32_ALPHABET[(buffer << (5 - bitsLeft)) & 31];
  }
  return output;
}

export function generateTotpSecret(byteLength = 20): string {
  if (!Number.isInteger(byteLength) || byteLength < 1) {
    throw new Error("TOTP secret byte length must be a positive integer.");
  }
  return encodeBase32(randomBytes(byteLength));
}

/** Minimum 80 bits of decoded secret material to fail closed on short keys. */
export function isValidTotpSecret(secret: string): boolean {
  try {
    return decodeBase32(secret).length >= 10;
  } catch {
    return false;
  }
}

function totpForCounter(key: Buffer, counter: number): string {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));

  const digest = createHmac("sha1", key).update(counterBuffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  return (binary % 10 ** TOTP_DIGITS).toString().padStart(TOTP_DIGITS, "0");
}

export function generateTotp(secret: string, timestampMs: number = Date.now()): string {
  const key = decodeBase32(secret);
  const counter = Math.floor(timestampMs / 1000 / TOTP_PERIOD_SECONDS);
  return totpForCounter(key, counter);
}

function normalizeCode(code: string): string {
  return code.replace(/[\s-]/g, "");
}

function codesEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  return aBuf.length === bBuf.length && timingSafeEqual(aBuf, bBuf);
}

export function verifyTotp(
  code: string,
  secret: string,
  options: { timestampMs?: number; window?: number } = {}
): boolean {
  const candidate = normalizeCode(code);
  if (!/^\d{6}$/.test(candidate)) return false;

  let key: Buffer;
  try {
    key = decodeBase32(secret);
  } catch {
    return false;
  }

  const timestampMs = options.timestampMs ?? Date.now();
  const configuredWindow = options.window ?? TOTP_WINDOW_STEPS;
  const window = Math.max(0, Math.floor(configuredWindow));
  const current = Math.floor(timestampMs / 1000 / TOTP_PERIOD_SECONDS);

  let matched = false;
  for (let offset = -window; offset <= window; offset++) {
    if (codesEqual(candidate, totpForCounter(key, current + offset))) {
      matched = true;
    }
  }
  return matched;
}

export function buildOtpauthUri(
  secret: string,
  accountName: string,
  issuer: string = TOTP_ISSUER
): string {
  const params = new URLSearchParams({
    secret: normalizeBase32Secret(secret),
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  return `otpauth://totp/${label}?${params.toString()}`;
}
