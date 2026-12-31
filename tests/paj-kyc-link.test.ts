// tests/paj-kyc-link.test.ts
//
// Pure unit tests for the Paj Compliance hosted-link callback builder used by
// the "use a different phone number" KYC flow.

import { describe, expect, it } from "vitest";
import {
  buildPajKycCallbackUrl,
  resolvePajKycReturnPath,
} from "@/lib/paj/kycLink";

describe("resolvePajKycReturnPath", () => {
  it("keeps a same-origin path", () => {
    expect(resolvePajKycReturnPath("/wallet")).toBe("/wallet");
    expect(resolvePajKycReturnPath("/settings/limits?tab=kyc")).toBe(
      "/settings/limits?tab=kyc"
    );
  });

  it("falls back for non-path or unsafe values", () => {
    expect(resolvePajKycReturnPath(undefined)).toBe("/settings/limits");
    expect(resolvePajKycReturnPath("")).toBe("/settings/limits");
    expect(resolvePajKycReturnPath("https://evil.example")).toBe(
      "/settings/limits"
    );
    expect(resolvePajKycReturnPath("//evil.example")).toBe("/settings/limits");
    expect(resolvePajKycReturnPath("/wallet\\evil")).toBe("/settings/limits");
    expect(resolvePajKycReturnPath("/wallet\nnext")).toBe("/settings/limits");
    expect(resolvePajKycReturnPath("/" + "a".repeat(600))).toBe(
      "/settings/limits"
    );
  });
});

describe("buildPajKycCallbackUrl", () => {
  it("builds an https callback that tags the return", () => {
    expect(
      buildPajKycCallbackUrl("https://app.comparta.xyz", "/wallet")
    ).toBe("https://app.comparta.xyz/wallet?kyc=return");
  });

  it("preserves query params and drops the hash", () => {
    expect(
      buildPajKycCallbackUrl(
        "https://app.comparta.xyz",
        "/settings/limits?tab=kyc#top"
      )
    ).toBe("https://app.comparta.xyz/settings/limits?tab=kyc&kyc=return");
  });

  it("uses the default return path for unsafe paths", () => {
    expect(
      buildPajKycCallbackUrl("https://app.comparta.xyz", "//evil.example")
    ).toBe("https://app.comparta.xyz/settings/limits?kyc=return");
  });

  it("returns null when the app URL is missing or not https", () => {
    expect(buildPajKycCallbackUrl(undefined, "/wallet")).toBeNull();
    expect(buildPajKycCallbackUrl("not a url", "/wallet")).toBeNull();
    expect(
      buildPajKycCallbackUrl("http://localhost:3000", "/wallet")
    ).toBeNull();
  });
});
