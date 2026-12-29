// lib/notifications/addresses.ts
//
// Single source of truth for outgoing sender identities. Transactional mail
// (OTP codes, invoices, payment notices, verification nudges) comes from a
// role address so it reads as official and stays reply-able. Personal
// campaigns (conversational notes and product updates) come from Chris so
// replies land with a real person.

export const COMPARTA_EMAIL_DOMAIN = "comparta.xyz";

export type EmailSenderPurpose = "transactional" | "personal";

export type EmailSenderIdentity = {
  from: string;
  replyTo: string;
};

const DEFAULT_SENDERS: Record<EmailSenderPurpose, EmailSenderIdentity> = {
  transactional: {
    from: "Comparta <hello@comparta.xyz>",
    replyTo: "hello@comparta.xyz",
  },
  personal: {
    from: "Chris from Comparta <chris@comparta.xyz>",
    replyTo: "chris@comparta.xyz",
  },
};

function extractAddress(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const angleMatch = trimmed.match(/<([^<>]+)>\s*$/);
  const address = (angleMatch ? angleMatch[1] : trimmed).trim().toLowerCase();
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address) ? address : null;
}

function isCompartaAddress(value: string): boolean {
  const address = extractAddress(value);
  if (!address) return false;
  const domain = address.slice(address.lastIndexOf("@") + 1);
  return domain === COMPARTA_EMAIL_DOMAIN || domain.endsWith(`.${COMPARTA_EMAIL_DOMAIN}`);
}

function readOverride(envValue: string | undefined, fallback: string): string {
  const candidate = envValue?.trim();
  if (candidate && isCompartaAddress(candidate)) return candidate;
  return fallback;
}

export function getEmailSender(purpose: EmailSenderPurpose): EmailSenderIdentity {
  const defaults = DEFAULT_SENDERS[purpose];
  const fromEnv =
    purpose === "personal" ? process.env.RESEND_PERSONAL_FROM : process.env.RESEND_FROM;
  const replyToEnv =
    purpose === "personal"
      ? process.env.RESEND_PERSONAL_REPLY_TO
      : process.env.RESEND_REPLY_TO;

  // Overrides are only honoured when they resolve to a comparta.xyz mailbox.
  // This prevents a stray RESEND_FROM like onboarding@resend.dev (Resend's
  // test sender) from silently overriding the production identity.
  return {
    from: readOverride(fromEnv, defaults.from),
    replyTo: readOverride(replyToEnv, defaults.replyTo),
  };
}

export function senderPurposeForTemplate(templateKey: string): EmailSenderPurpose {
  return templateKey === "conversational" || templateKey === "update"
    ? "personal"
    : "transactional";
}
