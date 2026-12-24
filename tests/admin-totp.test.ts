import { describe, expect, it } from "vitest";
import {
  buildOtpauthUri,
  decodeBase32,
  encodeBase32,
  generateTotp,
  generateTotpSecret,
  isValidTotpSecret,
  normalizeBase32Secret,
  verifyTotp,
} from "@/lib/admin/totp";

// RFC 6238 Appendix B SHA1 test secret: ASCII "12345678901234567890".
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("admin TOTP", () => {
  it("matches RFC 6238 SHA1 vectors (last 6 digits)", () => {
    const vectors: Array<[number, string]> = [
      [59, "287082"],
      [1111111109, "081804"],
      [1111111111, "050471"],
      [1234567890, "005924"],
      [2000000000, "279037"],
      [20000000000, "353130"],
    ];

    for (const [seconds, expected] of vectors) {
      expect(generateTotp(RFC_SECRET, seconds * 1000)).toBe(expected);
    }
  });

  it("decodes and encodes base32", () => {
    expect(decodeBase32(RFC_SECRET).toString("utf8")).toBe("12345678901234567890");
    expect(decodeBase32("gezd gnbv-gy3t qojq====").toString("utf8")).toBe(
      "1234567890"
    );
    expect(normalizeBase32Secret(" gezd gnbv-gy3t qojq====")).toBe(
      "GEZDGNBVGY3TQOJQ"
    );
    expect(encodeBase32(Buffer.from("12345678901234567890"))).toBe(RFC_SECRET);
  });

  it("accepts codes inside the ±1 step clock window only", () => {
    const base = 1_700_000_010_000; // exact 30-second boundary
    const current = generateTotp(RFC_SECRET, base);
    const previous = generateTotp(RFC_SECRET, base - 30_000);
    const next = generateTotp(RFC_SECRET, base + 30_000);
    const tooOld = generateTotp(RFC_SECRET, base - 60_000);
    const tooNew = generateTotp(RFC_SECRET, base + 60_000);

    expect(verifyTotp(current, RFC_SECRET, { timestampMs: base })).toBe(true);
    expect(verifyTotp(previous, RFC_SECRET, { timestampMs: base })).toBe(true);
    expect(verifyTotp(next, RFC_SECRET, { timestampMs: base })).toBe(true);
    expect(verifyTotp(tooOld, RFC_SECRET, { timestampMs: base })).toBe(false);
    expect(verifyTotp(tooNew, RFC_SECRET, { timestampMs: base })).toBe(false);
  });

  it("normalizes spacing/hyphens and rejects malformed input", () => {
    const base = 1_700_000_010_000;
    const code = generateTotp(RFC_SECRET, base);
    const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;

    expect(verifyTotp(spaced, RFC_SECRET, { timestampMs: base })).toBe(true);
    expect(verifyTotp(code.slice(0, 5), RFC_SECRET, { timestampMs: base })).toBe(false);
    expect(verifyTotp("abcdef", RFC_SECRET, { timestampMs: base })).toBe(false);
    expect(verifyTotp(code, "not-base32!!!", { timestampMs: base })).toBe(false);
    expect(verifyTotp(code, "", { timestampMs: base })).toBe(false);
  });

  it("generates unique 160-bit base32 secrets", () => {
    const a = generateTotpSecret();
    const b = generateTotpSecret();

    expect(a).toMatch(/^[A-Z2-7]{32}$/);
    expect(b).toMatch(/^[A-Z2-7]{32}$/);
    expect(a).not.toBe(b);
    expect(decodeBase32(a)).toHaveLength(20);
    expect(isValidTotpSecret(a)).toBe(true);
    expect(isValidTotpSecret(a.toLowerCase())).toBe(true);
  });

  it("fails closed for missing, malformed, or short secrets", () => {
    expect(isValidTotpSecret("")).toBe(false);
    expect(isValidTotpSecret("not-base32!!!")).toBe(false);
    expect(isValidTotpSecret(encodeBase32(Buffer.alloc(9, 1)))).toBe(false);
    expect(isValidTotpSecret(encodeBase32(Buffer.alloc(10, 1)))).toBe(true);
  });

  it("builds standard otpauth enrollment URIs", () => {
    const uri = buildOtpauthUri(RFC_SECRET, "admin@example.com");
    const parsed = new URL(uri);

    expect(parsed.protocol).toBe("otpauth:");
    expect(parsed.host).toBe("totp");
    expect(parsed.pathname).toBe("/Comparta%20Admin:admin%40example.com");
    expect(parsed.searchParams.get("secret")).toBe(RFC_SECRET);
    expect(parsed.searchParams.get("issuer")).toBe("Comparta Admin");
    expect(parsed.searchParams.get("algorithm")).toBe("SHA1");
    expect(parsed.searchParams.get("digits")).toBe("6");
    expect(parsed.searchParams.get("period")).toBe("30");
  });
});
