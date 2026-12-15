// lib/security/fieldCipher.ts
//
// Purpose-limited authenticated encryption for sensitive transient fields
// that must be persisted (currently Paj's opaque KYC session id and the
// masked phone shown while an OTP is pending).
//
// Design:
//   - AES-256-GCM with a fresh 96-bit random IV per seal.
//   - Key = HKDF-SHA256(secret, fixed domain salt, field context).
//     Prefer KYC_ENCRYPTION_KEY when set; otherwise derive from the already-
//     required NEXTAUTH_SECRET so deploys don't break. Rotating the underlying
//     secret only invalidates in-flight verification sessions (the caller
//     treats an undecryptable box as "start over"), never crashes.
//   - Caller supplies AAD (e.g. the user's externalUserId) so a ciphertext
//     copied to another user's row fails authentication.
//   - Returns null instead of throwing on tamper/decrypt failure.
//
// This module is NOT for storing BVN/NIN or OTP codes — those are never
// persisted anywhere.

import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { getEnv } from "@/lib/env";

const VERSION = "v1";
const IV_BYTES = 12;
const SALT = Buffer.from("comparta:paj-kyc:field-encryption:v1", "utf8");
const INFO = Buffer.from("paj-kyc-session", "utf8");

function deriveKey(): Buffer {
  const env = getEnv();
  const secret = env.KYC_ENCRYPTION_KEY?.trim() || env.NEXTAUTH_SECRET;
  return Buffer.from(
    hkdfSync("sha256", Buffer.from(secret, "utf8"), SALT, INFO, 32)
  );
}

export function sealSensitiveJson(value: unknown, aad: string): string | null {
  if (!aad) return null;
  try {
    const key = deriveKey();
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(aad, "utf8"));
    const plaintext = Buffer.from(JSON.stringify(value), "utf8");
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [
      VERSION,
      iv.toString("base64url"),
      tag.toString("base64url"),
      ciphertext.toString("base64url"),
    ].join(".");
  } catch {
    // Never log the value being sealed.
    return null;
  }
}

export function openSensitiveJson<T>(sealed: string, aad: string): T | null {
  if (!sealed || !aad) return null;
  const [version, ivPart, tagPart, ciphertextPart] = sealed.split(".");
  if (version !== VERSION || !ivPart || !tagPart || !ciphertextPart) return null;

  try {
    const key = deriveKey();
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(ivPart, "base64url")
    );
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(ciphertextPart, "base64url")),
      decipher.final(),
    ]);
    return JSON.parse(plaintext.toString("utf8")) as T;
  } catch {
    return null;
  }
}
