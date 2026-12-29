import { afterEach, describe, expect, it } from "vitest";
import {
  getEmailSender,
  getRecipientEmailIssue,
  senderPurposeForTemplate,
} from "@/lib/notifications/addresses";

const ENV_KEYS = [
  "RESEND_FROM",
  "RESEND_REPLY_TO",
  "RESEND_PERSONAL_FROM",
  "RESEND_PERSONAL_REPLY_TO",
] as const;

afterEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
});

describe("email sender identities", () => {
  it("routes conversational and update campaigns through Chris", () => {
    expect(senderPurposeForTemplate("conversational")).toBe("personal");
    expect(senderPurposeForTemplate("update")).toBe("personal");
    expect(getEmailSender("personal")).toEqual({
      from: "Chris from Comparta <chris@comparta.xyz>",
      replyTo: "chris@comparta.xyz",
    });
  });

  it("routes verification and announcement campaigns through hello", () => {
    expect(senderPurposeForTemplate("verification")).toBe("transactional");
    expect(senderPurposeForTemplate("announcement")).toBe("transactional");
    expect(getEmailSender("transactional")).toEqual({
      from: "Comparta <hello@comparta.xyz>",
      replyTo: "hello@comparta.xyz",
    });
  });

  it("ignores test or non-comparta sender overrides", () => {
    process.env.RESEND_FROM = "Comparta <onboarding@resend.dev>";
    process.env.RESEND_REPLY_TO = "test@example.com";
    process.env.RESEND_PERSONAL_FROM = "Comparta <hello@resend.dev>";

    expect(getEmailSender("transactional")).toEqual({
      from: "Comparta <hello@comparta.xyz>",
      replyTo: "hello@comparta.xyz",
    });
    expect(getEmailSender("personal")).toEqual({
      from: "Chris from Comparta <chris@comparta.xyz>",
      replyTo: "chris@comparta.xyz",
    });
  });

  it("honours overrides on the comparta.xyz domain", () => {
    process.env.RESEND_FROM = "Comparta <updates@comparta.xyz>";
    process.env.RESEND_PERSONAL_REPLY_TO = "support@comparta.xyz";

    expect(getEmailSender("transactional").from).toBe(
      "Comparta <updates@comparta.xyz>"
    );
    expect(getEmailSender("personal").replyTo).toBe("support@comparta.xyz");
  });
});

describe("campaign recipient validation", () => {
  it("flags reserved test domains that Resend rejects", () => {
    expect(getRecipientEmailIssue("ada@example.com")).toMatch(/reserved test domains/i);
    expect(getRecipientEmailIssue("test@sub.example.org")).toMatch(/reserved test domains/i);
    expect(getRecipientEmailIssue("user@foo.test")).toMatch(/reserved test domains/i);
    expect(getRecipientEmailIssue("broken")).toMatch(/invalid recipient/i);
  });

  it("accepts normal deliverable addresses", () => {
    expect(getRecipientEmailIssue("allan.stocaf@gmail.com")).toBeNull();
    expect(getRecipientEmailIssue("hello@comparta.xyz")).toBeNull();
    expect(getRecipientEmailIssue("njhtzlim@guerrillamailblock.com")).toBeNull();
  });
});
