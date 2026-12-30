import { describe, expect, it } from "vitest";
import {
  DEFAULT_TEMPLATES,
  MAX_EMAIL_RECIPIENTS,
  TEMPLATE_KEYS,
  buildCampaignEmailHtml,
  buildCampaignEmailText,
  buildPersonalization,
  isEligibleForTemplate,
  normalizeCopy,
  personalizeText,
  validateTemplateCopy,
} from "@/lib/campaigns/shared";

const APP_URL = "https://www.comparta.xyz";

describe("campaign personalization", () => {
  it("fills recipient fields and falls back when the name is missing", () => {
    const vars = buildPersonalization(
      { name: null, email: "ada+test@example.com", orgName: "Comparta Labs" },
      `${APP_URL}/`
    );

    expect(vars.firstName).toBe("there");
    expect(vars.name).toBe("there");
    expect(vars.organization).toBe("Comparta Labs");
    expect(vars.appUrl).toBe(APP_URL);
    expect(vars.verifyUrl).toBe(
      `${APP_URL}/verify-otp?purpose=verify&email=ada%2Btest%40example.com`
    );
    expect(personalizeText("Hi {{ firstName }}, welcome to {{organization}}.", vars)).toBe(
      "Hi there, welcome to Comparta Labs."
    );
  });

  it("uses the first name when a full name is present", () => {
    const vars = buildPersonalization(
      { name: "Ada Lovelace", email: "ada@example.com", orgName: "" },
      APP_URL
    );
    expect(vars.firstName).toBe("Ada");
    expect(vars.name).toBe("Ada Lovelace");
    expect(vars.organization).toBe("your organization");
  });

  it("only allows verification nudges for unverified emails", () => {
    expect(isEligibleForTemplate("verification", false)).toBe(true);
    expect(isEligibleForTemplate("verification", true)).toBe(false);
    for (const key of TEMPLATE_KEYS.filter((k) => k !== "verification")) {
      expect(isEligibleForTemplate(key, true)).toBe(true);
      expect(isEligibleForTemplate(key, false)).toBe(false);
    }
  });
});

describe("campaign email rendering", () => {
  const vars = buildPersonalization(
    { name: "Ada <Lovelace>", email: "ada@example.com", orgName: "Comparta" },
    APP_URL
  );

  it("escapes recipient text and avoids raw HTML injection", () => {
    const html = buildCampaignEmailHtml(
      {
        subject: "Hello {{firstName}}",
        body: "Hi {{firstName}},\n\n<script>alert(1)</script> & hello",
        ctaLabel: "",
        ctaUrl: "",
      },
      vars
    );

    expect(html).toContain("Hi Ada,");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; hello");
    expect(html).not.toContain("<script>alert(1)</script>");
  });

  it("puts the CTA button above the sign-off and stays table-based", () => {
    const html = buildCampaignEmailHtml(DEFAULT_TEMPLATES.verification, vars);
    const ctaPosition = html.indexOf("Confirm my email");
    const signOffPosition = html.indexOf("Talk soon,");
    expect(ctaPosition).toBeGreaterThan(-1);
    expect(signOffPosition).toBeGreaterThan(ctaPosition);
    expect(html).toContain('role="presentation"');
    expect(html).toContain("max-width:600px");
    expect(html).toContain("https://www.comparta.xyz/logo.png");
    expect(html).toContain("Hi Ada,");
    expect(html).toContain("https://www.comparta.xyz/verify-otp?purpose=verify&amp;email=ada%40example.com");
    expect(html).not.toContain("{{firstName}}");
  });

  it("omits the button when CTA fields are incomplete or unsafe", () => {
    const html = buildCampaignEmailHtml(
      {
        subject: "Hello",
        body: "Hi {{firstName}},\n\nShort note.",
        ctaLabel: "Click",
        ctaUrl: "javascript:alert(1)",
      },
      vars
    );
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain(">Click</a>");
  });

  it("builds a readable plain-text fallback with CTA and footer", () => {
    const text = buildCampaignEmailText(DEFAULT_TEMPLATES.verification, vars);
    expect(text).toContain("Hi Ada,");
    expect(text).toContain(
      "Confirm my email: https://www.comparta.xyz/verify-otp?purpose=verify&email=ada%40example.com"
    );
    expect(text.indexOf("Confirm my email:")).toBeLessThan(text.indexOf("Talk soon,"));
    expect(text).toContain("You're receiving this because you have a Comparta account.");
  });

  it("renders plain paths against the app URL", () => {
    const html = buildCampaignEmailHtml(
      {
        subject: "A note",
        body: "Hi {{firstName}},\n\nHello there.\n\nWarmly,\nThe Comparta team",
        ctaLabel: "Open dashboard",
        ctaUrl: "/dashboard",
      },
      vars
    );
    expect(html).toContain('href="https://www.comparta.xyz/dashboard"');
  });
});

describe("campaign copy validation", () => {
  it("ships valid default copy for every template", () => {
    for (const key of TEMPLATE_KEYS) {
      expect(validateTemplateCopy(DEFAULT_TEMPLATES[key])).toEqual([]);
    }
  });

  it("requires bracketed prompts to be replaced before sending", () => {
    for (const key of ["announcement", "update"] as const) {
      const issues = validateTemplateCopy(DEFAULT_TEMPLATES[key], {
        forSend: true,
      });
      expect(issues.some((issue) => issue.message.includes("bracketed"))).toBe(true);
    }
    expect(
      validateTemplateCopy(DEFAULT_TEMPLATES.verification, { forSend: true })
    ).toEqual([]);
    expect(
      validateTemplateCopy(DEFAULT_TEMPLATES.conversational, { forSend: true })
    ).toEqual([]);
  });

  it("rejects unknown placeholders, half-filled buttons and unsafe links", () => {
    const unknown = validateTemplateCopy({
      subject: "Hi {{nickname}}",
      body: "Hello {{firstName}}",
      ctaLabel: "",
      ctaUrl: "",
    });
    expect(unknown[0]?.message).toContain("{{nickname}}");

    const halfButton = validateTemplateCopy({
      subject: "Hello",
      body: "Short and friendly.",
      ctaLabel: "Open",
      ctaUrl: "",
    });
    expect(halfButton[0]?.message).toContain("both a button label and a link");

    const badUrl = validateTemplateCopy({
      subject: "Hello",
      body: "Short and friendly.",
      ctaLabel: "Open",
      ctaUrl: "javascript:alert(1)",
    });
    expect(badUrl.some((issue) => issue.field === "ctaUrl")).toBe(true);
  });

  it("normalizes subject whitespace and line endings", () => {
    expect(
      normalizeCopy({
        subject: "  Hello\n  there  ",
        body: "  Line one\r\n\r\nLine two  ",
        ctaLabel: " Open ",
        ctaUrl: " {{appUrl}}/dashboard ",
      })
    ).toEqual({
      subject: "Hello there",
      body: "Line one\n\nLine two",
      ctaLabel: "Open",
      ctaUrl: "{{appUrl}}/dashboard",
    });
  });

  it("caps a single send at 85 recipients", () => {
    expect(MAX_EMAIL_RECIPIENTS).toBe(85);
  });
});
