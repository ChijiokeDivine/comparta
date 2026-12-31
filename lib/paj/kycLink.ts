// lib/paj/kycLink.ts
//
// Pure helpers for Paj Compliance hosted verification links. The hosted page
// is the fallback for someone who no longer has the phone number on their
// BVN/NIN record: Paj lets them verify with another Nigerian number after
// confirming their name and date of birth.

const DEFAULT_KYC_RETURN_PATH = "/settings/limits";
const MAX_RETURN_PATH_LENGTH = 512;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

/** Returns a safe same-origin path to return to after Paj verification. */
export function resolvePajKycReturnPath(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_KYC_RETURN_PATH;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_RETURN_PATH_LENGTH) {
    return DEFAULT_KYC_RETURN_PATH;
  }
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return DEFAULT_KYC_RETURN_PATH;
  }
  if (trimmed.includes("\\") || CONTROL_CHARS_RE.test(trimmed)) {
    return DEFAULT_KYC_RETURN_PATH;
  }
  return trimmed;
}

/**
 * Builds the https callback URL Paj requires, preserving the page the user
 * started from and tagging the return so the KYC panel refreshes status.
 * Returns null when the app base URL is missing or not https.
 */
export function buildPajKycCallbackUrl(
  baseUrl: string | undefined,
  returnPath?: unknown
): string | null {
  if (!baseUrl) return null;
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return null;
  }
  if (base.protocol !== "https:") return null;

  let callback: URL;
  try {
    callback = new URL(resolvePajKycReturnPath(returnPath), base.origin);
  } catch {
    return null;
  }
  if (callback.origin !== base.origin) return null;
  callback.hash = "";
  callback.searchParams.set("kyc", "return");
  return callback.toString();
}
