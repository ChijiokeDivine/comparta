// lib/campaigns/shared.ts
//
// Pure campaign helpers shared by the admin browser UI, API routes and the
// Resend sender. Keep this file free of Prisma, Node APIs and secrets.

export const MAX_EMAIL_RECIPIENTS = 85;

export const TEMPLATE_KEYS = [
  "verification",
  "announcement",
  "conversational",
  "update",
] as const;

export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

export const ACCOUNT_TYPE_VALUES = [
  "STUDENT",
  "PERSONAL",
  "BUSINESS",
  "ORGANIZATION",
] as const;

export type AccountTypeValue = (typeof ACCOUNT_TYPE_VALUES)[number];

export type CampaignAudienceFilters = {
  q?: string;
  verified?: "1" | "0";
  accountType?: AccountTypeValue;
  country?: string;
};

export type TemplateEligibility = "verified" | "unverified";

export type TemplateMeta = {
  key: TemplateKey;
  name: string;
  description: string;
  eligibility: TemplateEligibility;
  hint: string;
};

export const TEMPLATE_META: Record<TemplateKey, TemplateMeta> = {
  verification: {
    key: "verification",
    name: "Email not verified",
    description: "A gentle nudge to confirm their email and finish setup.",
    eligibility: "unverified",
    hint: "Goes only to people whose email isn't verified yet.",
  },
  announcement: {
    key: "announcement",
    name: "Announcement",
    description: "Share a new feature, integration or something worth knowing.",
    eligibility: "verified",
    hint: "Goes only to people with a verified email.",
  },
  conversational: {
    key: "conversational",
    name: "Conversational",
    description: "A short, personal note from the team. No pitch needed.",
    eligibility: "verified",
    hint: "Goes only to people with a verified email.",
  },
  update: {
    key: "update",
    name: "Update",
    description: "Tell people what's changed or improved in Comparta.",
    eligibility: "verified",
    hint: "Goes only to people with a verified email.",
  },
};

export type EmailTemplateCopy = {
  subject: string;
  body: string;
  ctaLabel: string;
  ctaUrl: string;
};

export const PERSONALIZATION_TOKENS = [
  { key: "firstName", token: "{{firstName}}", hint: "First name, or “there”" },
  { key: "name", token: "{{name}}", hint: "Full name" },
  { key: "email", token: "{{email}}", hint: "Recipient email" },
  { key: "organization", token: "{{organization}}", hint: "Organization name" },
  { key: "verifyUrl", token: "{{verifyUrl}}", hint: "Email verification link" },
  { key: "appUrl", token: "{{appUrl}}", hint: "Comparta app URL" },
] as const;

export type PersonalizationKey = (typeof PERSONALIZATION_TOKENS)[number]["key"];
export type PersonalizationVars = Record<PersonalizationKey, string>;

const KNOWN_PLACEHOLDERS = new Set<string>(
  PERSONALIZATION_TOKENS.map((item) => item.key)
);

const SAMPLE_VARS: PersonalizationVars = {
  firstName: "Ada",
  name: "Ada Lovelace",
  email: "ada@example.com",
  organization: "Comparta",
  appUrl: "https://www.comparta.xyz",
  verifyUrl:
    "https://www.comparta.xyz/verify-otp?purpose=verify&email=ada%40example.com",
};

export const DEFAULT_TEMPLATES: Record<TemplateKey, EmailTemplateCopy> = {
  verification: {
    subject: "One small step left on Comparta",
    body: `Hi {{firstName}},

You're almost all set on Comparta. We just need to confirm this is your email.

It takes less than a minute. Tap the button below, request a code, and type in the 6 digits.

Then you're in.

If you didn't create an account, you can ignore this email.

Talk soon,
The Comparta team`,
    ctaLabel: "Confirm my email",
    ctaUrl: "{{verifyUrl}}",
  },
  announcement: {
    subject: "Something new on Comparta",
    body: `Hi {{firstName}},

We've added something new to Comparta, and we wanted you to be among the first to try it.

It's live in your account now. Nothing to install or set up.

[Say what's new in a sentence or two, and why it helps.]

If you have questions or ideas, just reply to this email. We read every one.

The Comparta team`,
    ctaLabel: "Take a look",
    ctaUrl: "{{appUrl}}/dashboard",
  },
  conversational: {
    subject: "A quick note from us",
    body: `Hi {{firstName}},

I wanted to say a proper thank you for using Comparta.

We're a small team, and everyone who trusts us with their money matters. If something's been on your mind, or we could do something better, I'd love to hear it.

Just reply to this email. It comes straight to us.

Warmly,
The Comparta team`,
    ctaLabel: "",
    ctaUrl: "",
  },
  update: {
    subject: "A few things we've improved on Comparta",
    body: `Hi {{firstName}},

We've been making a few improvements to Comparta, and they're ready for you.

[Share what changed in a sentence or two. Keep it short and useful.]

Everything works the same way, just a little smoother.

If something doesn't feel right, just reply and let us know.

The Comparta team`,
    ctaLabel: "See what's new",
    ctaUrl: "{{appUrl}}/dashboard",
  },
};

export type CampaignTemplate = EmailTemplateCopy &
  TemplateMeta & {
    updatedAt: string | null;
  };

export type CampaignRecipientView = {
  id: string;
  name: string | null;
  email: string;
  emailVerified: boolean;
  orgName: string;
  country: string | null;
  accountType: string | null;
  createdAt: string;
};

export type CampaignAudienceSummary = {
  total: number;
  verified: number;
  unverified: number;
};

export type CampaignSendMode = "selected" | "audience";

export type CampaignCopyIssue = {
  field: "subject" | "body" | "ctaLabel" | "ctaUrl";
  message: string;
};

export type CampaignSendResult = {
  ok: boolean;
  campaignId: string;
  total: number;
  sent: number;
  failed: number;
  errors: Array<{ email: string; error: string }>;
};

export type CampaignStatus = "SENDING" | "SENT" | "PARTIAL" | "FAILED";
export type EmailDeliveryStatus = "PENDING" | "SENT" | "FAILED";

export type CampaignSendRecord = {
  id: string;
  email: string;
  name: string | null;
  status: EmailDeliveryStatus;
  resendId: string | null;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
};

export type CampaignRecord = {
  id: string;
  templateKey: string;
  templateName: string;
  subject: string;
  mode: string;
  recipientCount: number;
  sentCount: number;
  failedCount: number;
  status: CampaignStatus;
  createdAt: string;
  completedAt: string | null;
  sends: CampaignSendRecord[];
};

export type CampaignEmailStats = {
  totalSent: number;
  last30Days: number;
};

// ── Copy helpers ─────────────────────────────────────────────────────────

export function normalizeCopy(copy: EmailTemplateCopy): EmailTemplateCopy {
  const body = copy.body.replace(/\r\n?/g, "\n").trim();
  return {
    subject: copy.subject.replace(/\r\n?/g, " ").replace(/\s+/g, " ").trim(),
    body,
    ctaLabel: copy.ctaLabel
      .replace(/\r\n?/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
    ctaUrl: copy.ctaUrl.trim(),
  };
}

export function findUnknownPlaceholders(text: string): string[] {
  const unknown = new Set<string>();
  for (const match of text.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) {
    const key = match[1];
    if (key && !KNOWN_PLACEHOLDERS.has(key)) unknown.add(key);
  }
  return [...unknown];
}

export function personalizeText(
  text: string,
  vars: PersonalizationVars
): string {
  return text.replace(
    /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
    (full, key: string) =>
      Object.prototype.hasOwnProperty.call(vars, key)
        ? (vars[key as PersonalizationKey] ?? "")
        : full
  );
}

export function buildPersonalization(
  recipient: { name: string | null; email: string; orgName?: string | null },
  appUrl: string
): PersonalizationVars {
  const base = appUrl.trim().replace(/\/+$/, "") || "https://www.comparta.xyz";
  const fullName = (recipient.name ?? "").trim();
  return {
    firstName: fullName ? fullName.split(/\s+/)[0] : "there",
    name: fullName || "there",
    email: recipient.email,
    organization:
      (recipient.orgName ?? "").trim() || "your organization",
    appUrl: base,
    verifyUrl: `${base}/verify-otp?purpose=verify&email=${encodeURIComponent(
      recipient.email
    )}`,
  };
}

export function isEligibleForTemplate(
  key: TemplateKey,
  emailVerified: boolean
): boolean {
  return key === "verification" ? !emailVerified : emailVerified;
}

export function resolveCtaUrl(
  ctaUrl: string,
  vars: PersonalizationVars
): string | null {
  const raw = ctaUrl.trim();
  if (!raw) return null;
  const resolved = personalizeText(raw, vars).trim();
  if (!resolved) return null;
  const candidate = resolved.startsWith("/")
    ? `${vars.appUrl}${resolved}`
    : resolved;
  return /^https?:\/\/[^\s]+$/i.test(candidate) ? candidate : null;
}

function placeholderIssue(field: string, unknown: string[]): CampaignCopyIssue | null {
  if (unknown.length === 0) return null;
  const names = unknown.map((name) => `{{${name}}}`).join(", ");
  return {
    field: field as CampaignCopyIssue["field"],
    message: `Unknown placeholder${unknown.length > 1 ? "s" : ""} ${names} in the ${field === "ctaLabel" ? "button label" : field === "ctaUrl" ? "button link" : field === "body" ? "message" : field}.`,
  };
}

export function validateTemplateCopy(
  copy: EmailTemplateCopy,
  options: { forSend?: boolean } = {}
): CampaignCopyIssue[] {
  const value = normalizeCopy(copy);
  const issues: CampaignCopyIssue[] = [];
  const draftPrompt = /\[[^\]\r\n]{2,160}\]/;

  if (!value.subject) {
    issues.push({ field: "subject", message: "Add a subject line." });
  } else if (value.subject.length > 180) {
    issues.push({
      field: "subject",
      message: "Keep the subject under 180 characters.",
    });
  }

  if (!value.body) {
    issues.push({ field: "body", message: "Write a short message." });
  } else if (value.body.length > 6000) {
    issues.push({
      field: "body",
      message: "Keep the message under 6,000 characters.",
    });
  }

  const hasLabel = value.ctaLabel.length > 0;
  const hasUrl = value.ctaUrl.length > 0;
  if (hasLabel !== hasUrl) {
    issues.push({
      field: hasLabel ? "ctaUrl" : "ctaLabel",
      message: "Add both a button label and a link, or leave both empty.",
    });
  }
  if (value.ctaLabel.length > 60) {
    issues.push({
      field: "ctaLabel",
      message: "Keep the button label under 60 characters.",
    });
  }
  if (value.ctaUrl.length > 500) {
    issues.push({ field: "ctaUrl", message: "That button link is too long." });
  }
  if (hasLabel && hasUrl && !resolveCtaUrl(value.ctaUrl, SAMPLE_VARS)) {
    issues.push({
      field: "ctaUrl",
      message:
        "Button link must be an http(s) URL, a path starting with /, or a placeholder like {{verifyUrl}}.",
    });
  }

  const fieldValues: Array<[CampaignCopyIssue["field"], string]> = [
    ["subject", value.subject],
    ["body", value.body],
    ["ctaLabel", value.ctaLabel],
    ["ctaUrl", value.ctaUrl],
  ];
  for (const [field, text] of fieldValues) {
    const issue = placeholderIssue(field, findUnknownPlaceholders(text));
    if (issue) issues.push(issue);
  }

  if (options.forSend) {
    if (draftPrompt.test(value.subject)) {
      issues.push({
        field: "subject",
        message: "Replace the bracketed placeholder text before sending.",
      });
    }
    if (draftPrompt.test(value.body)) {
      issues.push({
        field: "body",
        message: "Replace the bracketed placeholder text before sending.",
      });
    }
    if (draftPrompt.test(value.ctaLabel)) {
      issues.push({
        field: "ctaLabel",
        message: "Replace the bracketed placeholder text before sending.",
      });
    }
  }

  return issues;
}

// ── Email rendering ──────────────────────────────────────────────────────

const FONT_STACK =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const BRAND_LOGO_URL = "https://www.comparta.xyz/logo.png";
const BRAND_HOME_URL = "https://www.comparta.xyz";
const EMAIL_BACKGROUND = "#f2f2f7";
const EMAIL_HEADING_COLOR = "#0B1E3F";
const EMAIL_BODY_COLOR = "#52617A";
const EMAIL_MUTED_COLOR = "#7C8CA6";
const EMAIL_ACCENT_COLOR = "#2A5CE6";
const PARAGRAPH_STYLE = `margin:0 0 16px;font-family:${FONT_STACK};font-size:14px;line-height:1.65;color:${EMAIL_BODY_COLOR};`;
const SIGNOFF_STYLE = `margin:24px 0 0;font-family:${FONT_STACK};font-size:14px;line-height:1.65;color:${EMAIL_HEADING_COLOR};`;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function splitBlocks(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
}

const SIGN_OFF_LINE =
  /^(?:warmly|warm regards|best|best regards|kind regards|regards|talk soon|speak soon|thanks|thanks again|many thanks|thank you|cheers|take care|all the best|with care|sincerely|love)[,!.]*$/i;

function isSignOffBlock(block: string): boolean {
  const lines = block
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return false;
  if (lines.length === 1) {
    return (
      SIGN_OFF_LINE.test(lines[0]) ||
      /^(the comparta team|comparta team)[,!.]*$/i.test(lines[0])
    );
  }
  return lines.length === 2 && SIGN_OFF_LINE.test(lines[0]);
}

type PreparedMessage = {
  blocks: string[];
  signOff: string | null;
  cta: { label: string; url: string } | null;
};

function prepareMessage(
  copy: EmailTemplateCopy,
  vars: PersonalizationVars
): PreparedMessage {
  const value = normalizeCopy(copy);
  const blocks = splitBlocks(value.body);
  let signOff: string | null = null;
  if (blocks.length > 1 && isSignOffBlock(blocks[blocks.length - 1])) {
    signOff = blocks.pop() ?? null;
  }

  const ctaLabel = personalizeText(value.ctaLabel, vars).trim();
  const ctaUrl = resolveCtaUrl(value.ctaUrl, vars);
  return {
    blocks,
    signOff,
    cta: ctaLabel && ctaUrl ? { label: ctaLabel, url: ctaUrl } : null,
  };
}

function paragraphHtml(
  text: string,
  vars: PersonalizationVars,
  style = PARAGRAPH_STYLE
): string {
  const html = personalizeText(text, vars)
    .split("\n")
    .map((line) => escapeHtml(line))
    .join("<br />");
  return `<p style="${style}">${html}</p>`;
}

function ctaHtml(cta: { label: string; url: string }): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 0;border-collapse:separate;line-height:100%;">
<tr>
<td align="center" bgcolor="${EMAIL_ACCENT_COLOR}" style="background-color:${EMAIL_ACCENT_COLOR};border-radius:8px;">
<a href="${escapeHtml(cta.url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;font-family:${FONT_STACK};font-size:14px;font-weight:600;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:8px;">${escapeHtml(cta.label)}</a>
</td>
</tr>
</table>`;
}

export function buildCampaignEmailHtml(
  copy: EmailTemplateCopy,
  vars: PersonalizationVars
): string {
  const value = normalizeCopy(copy);
  const { blocks, signOff, cta } = prepareMessage(value, vars);
  const messageHtml = blocks
    .map((block) => paragraphHtml(block, vars))
    .join("");
  const buttonHtml = cta ? ctaHtml(cta) : "";
  const signOffHtml = signOff
    ? paragraphHtml(signOff, vars, SIGNOFF_STYLE)
    : "";
  const previewText = personalizeText(blocks[1] ?? blocks[0] ?? "", vars)
    .replace(/\s+/g, " ")
    .slice(0, 120);
  const title = personalizeText(value.subject, vars);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="x-apple-disable-message-reformatting" />
<title>${escapeHtml(title)}</title>
<style>
@media only screen and (max-width: 480px) {
  .email-wrap { padding: 16px 8px !important; }
  .email-pad { padding-left: 22px !important; padding-right: 22px !important; }
}
</style>
</head>
<body style="margin:0;padding:0;background-color:${EMAIL_BACKGROUND};-webkit-text-size-adjust:100%;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${escapeHtml(previewText)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${EMAIL_BACKGROUND}" style="background-color:${EMAIL_BACKGROUND};border-collapse:collapse;">
<tr>
<td class="email-wrap" align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;border-collapse:collapse;background-color:#ffffff;">
<tr>
<td class="email-pad" align="left" style="padding:28px 32px 20px;">
<a href="${BRAND_HOME_URL}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">
<img src="${BRAND_LOGO_URL}" width="132" alt="Comparta" style="display:block;border:0;outline:none;text-decoration:none;height:auto;width:132px;font-family:${FONT_STACK};font-size:18px;font-weight:700;color:${EMAIL_HEADING_COLOR};" />
</a>
</td>
</tr>
<tr>
<td class="email-pad" style="padding:0 32px;">
<div style="border-top:1px solid #eeeeee;font-size:1px;line-height:1px;">&nbsp;</div>
</td>
</tr>
<tr>
<td class="email-pad" align="left" style="padding:26px 32px 30px;">
<h1 style="margin:0 0 24px;font-family:${FONT_STACK};font-size:24px;font-weight:600;line-height:1.25;letter-spacing:-0.02em;color:${EMAIL_HEADING_COLOR};">${escapeHtml(title)}</h1>
${messageHtml}
${buttonHtml}
${signOffHtml}
</td>
</tr>
<tr>
<td class="email-pad" align="center" style="padding:0 32px;">
<div style="border-top:1px solid #eeeeee;font-size:1px;line-height:1px;">&nbsp;</div>
</td>
</tr>
<tr>
<td class="email-pad" align="left" style="padding:20px 32px 28px;font-family:${FONT_STACK};font-size:12px;line-height:1.6;color:${EMAIL_MUTED_COLOR};">
<a href="${BRAND_HOME_URL}" target="_blank" rel="noopener noreferrer" style="color:${EMAIL_ACCENT_COLOR};text-decoration:none;">Comparta</a> · You're receiving this because you have a Comparta account.<br />
Questions or feedback? Just reply to this email.
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>`;
}

export function buildCampaignEmailText(
  copy: EmailTemplateCopy,
  vars: PersonalizationVars
): string {
  const { blocks, signOff, cta } = prepareMessage(normalizeCopy(copy), vars);
  const parts = blocks.map((block) => personalizeText(block, vars));
  if (cta) parts.push(`${cta.label}: ${cta.url}`);
  if (signOff) parts.push(personalizeText(signOff, vars));
  parts.push(
    "--\nYou're receiving this because you have a Comparta account."
  );
  return parts.join("\n\n");
}
