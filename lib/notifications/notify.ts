// lib/notifications/notify.ts
//
// Email (Resend) and in-app notification hooks. Same pattern as
// notifyPaymentReceived in lib/transfers/receive.ts and
// notifyPaymentFailed in jobs/confirmTransaction.ts.
//
// Every function here is deliberately best-effort: callers should never
// let a notification failure roll back or fail the underlying invoice
// operation (creation, sending, payment). Catch at the call site.

import { Resend } from "resend";
import { getEmailSender } from "@/lib/notifications/addresses";
import {
  BRAND_HOME_URL,
  emailAmountCard,
  emailButton,
  emailCodeCard,
  emailHeading,
  emailMetaTable,
  emailParagraph,
  emailPill,
  escapeHtml,
  renderEmailLayout,
} from "@/lib/notifications/email-layout";

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

export interface InvoiceEmailContext {
  invoiceId: string;
  orgLegalName: string;
  recipientEmail: string;
  total: string; // decimal string
  currency: string;
  dueDate: Date;
  publicUrl: string;
}

export interface PaymentReceivedEmailContext {
  orgLegalName: string;
  recipientEmails: string[];
  amount: string; // decimal, e.g. "20.00"
  currency: string; // "USDC"
  description: string | null;
  paymentId: string;
  linkSlug: string;
  confirmedAt: Date;
  method: "WALLET" | "CARD" | "TRANSFER";
  dashboardUrl: string; // e.g. https://www.comparta.xyz/payment-links/{id}
}

function formatMoneyEmail(decimalString: string): string {
  const [whole, frac = ""] = decimalString.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${grouped}.${frac.padEnd(2, "0").slice(0, 2)}`;
}

function formatDateEmail(d: Date): string {
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function buildInvoiceEmailHtml(ctx: InvoiceEmailContext, opts?: { reminder?: boolean; daysPastDue?: number }): string {
  const amountLine = `${formatMoneyEmail(ctx.total)} ${ctx.currency}`;
  const dueLine = formatDateEmail(ctx.dueDate);
  const isOverdue = !!opts?.reminder && !!opts.daysPastDue && opts.daysPastDue > 0;

  const heading = isOverdue
    ? `Overdue by ${opts!.daysPastDue} day${opts!.daysPastDue === 1 ? "" : "s"}`
    : opts?.reminder
      ? `Invoice due ${dueLine}`
      : `New invoice from ${ctx.orgLegalName}`;

  const pill = isOverdue
    ? emailPill("Overdue", "danger")
    : opts?.reminder
      ? emailPill("Reminder", "warning")
      : "";

  const intro = isOverdue
    ? `This invoice from ${ctx.orgLegalName} is now overdue. Please review it and settle the balance as soon as you can.`
    : opts?.reminder
      ? `A quick reminder that your invoice from ${ctx.orgLegalName} is due on ${dueLine}.`
      : `Here's your invoice from ${ctx.orgLegalName}. Review the details and pay when you're ready.`;

  const invoiceRef = `${ctx.invoiceId.slice(0, 8)}…${ctx.invoiceId.slice(-5)}`;
  const content = `${pill}${emailHeading(heading)}${emailParagraph(intro)}${emailAmountCard({
    label: "Amount due",
    value: amountLine,
  })}${emailMetaTable([
    { label: "From", value: ctx.orgLegalName },
    { label: "Due date", value: dueLine },
    { label: "Invoice", value: invoiceRef },
  ])}${emailButton({ label: "View & pay invoice", url: ctx.publicUrl })}`;

  return renderEmailLayout({
    title: heading,
    previewText: `${amountLine} due ${dueLine} — ${ctx.orgLegalName}`,
    contentHtml: content,
    footerHtml: `You're receiving this because ${escapeHtml(ctx.orgLegalName)} sent you an invoice on <a href="${BRAND_HOME_URL}" target="_blank" rel="noopener noreferrer" style="color:#2A5CE6;text-decoration:none;">Comparta</a>.`,
  });
}

function buildInvoiceEmailText(ctx: InvoiceEmailContext, opts?: { reminder?: boolean; daysPastDue?: number }): string {
  const amountLine = `${formatMoneyEmail(ctx.total)} ${ctx.currency}`;
  const dueLine = formatDateEmail(ctx.dueDate);
  const heading = opts?.reminder
    ? opts.daysPastDue && opts.daysPastDue > 0
      ? `Invoice overdue by ${opts.daysPastDue} day${opts.daysPastDue === 1 ? "" : "s"}`
      : `Payment reminder from ${ctx.orgLegalName}`
    : `New invoice from ${ctx.orgLegalName}`;

  return `${heading}

Amount due: ${amountLine}
From: ${ctx.orgLegalName}
Due date: ${dueLine}
Invoice: ${ctx.invoiceId}

${ctx.publicUrl}

— Comparta`;
}

async function sendInvoiceEmail(
  ctx: InvoiceEmailContext,
  subject: string,
  idempotencyKey: string,
  opts?: { reminder?: boolean; daysPastDue?: number }
): Promise<void> {
  if (!resend) {
    console.log(
      `[notify] RESEND_API_KEY not set - would email invoice ${ctx.invoiceId} to ${ctx.recipientEmail}: ${subject}`
    );
    return;
  }

  const { data, error } = await resend.emails.send({
    from: getEmailSender("transactional").from,
    replyTo: getEmailSender("transactional").replyTo,
    to: [ctx.recipientEmail],
    subject,
    html: buildInvoiceEmailHtml(ctx, opts),
    text: buildInvoiceEmailText(ctx, opts),
    // idempotencyKey,
    tags: [
      { name: "category", value: opts?.reminder ? "invoice-reminder" : "invoice-created" },
      { name: "invoice_id", value: ctx.invoiceId },
    ],
  });

  if (error) {
    console.error(`[notify] resend failed for invoice ${ctx.invoiceId} -> ${ctx.recipientEmail}`, error);
    return;
  }

  console.log(`[notify] invoice ${ctx.invoiceId} emailed to ${ctx.recipientEmail} (id=${data?.id ?? "?"})`);
}

/** Sent when an invoice transitions DRAFT -> SENT. */
export async function sendInvoiceCreatedEmail(ctx: InvoiceEmailContext): Promise<void> {
  const subject = `${ctx.orgLegalName} sent you an invoice`;
  await sendInvoiceEmail(ctx, subject, `invoice-sent/${ctx.invoiceId}`);
}

/** Sent for the rate-limited overdue reminder schedule (due date, +3d, +7d). */
export async function sendInvoiceReminderEmail(
  ctx: InvoiceEmailContext & { daysPastDue: number }
): Promise<void> {
  const subject =
    ctx.daysPastDue > 0
      ? `Overdue: ${ctx.orgLegalName} invoice (${ctx.daysPastDue}d past due)`
      : `Reminder: ${ctx.orgLegalName} invoice due ${formatDateEmail(ctx.dueDate)}`;
  await sendInvoiceEmail(
    ctx,
    subject,
    `invoice-reminder/${ctx.invoiceId}/${ctx.daysPastDue}d`,
    { reminder: true, daysPastDue: ctx.daysPastDue }
  );
}

/** In-app notification when the invoice recipient happens to be an existing Comparta org. */
export async function notifyInAppInvoiceReceived(recipientOrgId: string, invoiceId: string): Promise<void> {
  console.log(`[notify] TODO: in-app notify org ${recipientOrgId} of new invoice ${invoiceId}`);
}

/** Notifies the issuing org once an invoice auto-reconciles to PAID. */
export async function notifyIssuerInvoicePaid(issuerOrgId: string, invoiceId: string): Promise<void> {
  console.log(`[notify] TODO: notify issuer org ${issuerOrgId} that invoice ${invoiceId} was paid`);
}

/**
 * Flags an inbound payment that couldn't be cleanly reconciled to exactly
 * one invoice (amount matched zero or more-than-one open invoice) for
 * manual review. v1 has no dedicated queue/table for this - it's a loud
 * log line an operator monitors, same posture as the reconciliation
 * worker's mismatch logging in jobs/workers/reconciliation.worker.ts.
 */
export async function flagPaymentForManualReconciliation(
  orgId: string,
  onchainTransactionId: string,
  reason: string
): Promise<void> {
  console.error(
    `[notify] MANUAL RECONCILIATION NEEDED: org ${orgId}, onchainTransaction ${onchainTransactionId} - ${reason}`
  );
}

/**
 * Flags a ledger-vs-onchain drift that the automatic reconciler could not
 * safely repair on its own (money appears genuinely missing, or a read was
 * incomplete). Same posture as flagPaymentForManualReconciliation: a loud,
 * structured log line an operator monitors. Never silently writes the
 * discrepancy off.
 */
export async function flagLedgerOnchainDrift(result: {
  orgId: string;
  status: string;
  fundsLocation: string;
  ledgerTotal: bigint;
  arcPlain: bigint | null;
  unifiedConfirmed: bigint | null;
  drift: bigint | null;
  errors: string[];
}): Promise<void> {
  console.error(
    `[notify] LEDGER/ONCHAIN DRIFT NEEDS ATTENTION: org=${result.orgId} ` +
      `status=${result.status} location=${result.fundsLocation} ` +
      `ledger=${result.ledgerTotal} arc=${result.arcPlain ?? "?"} ` +
      `unified=${result.unifiedConfirmed ?? "?"} drift=${result.drift ?? "?"}` +
      (result.errors.length ? ` errors=${JSON.stringify(result.errors)}` : "")
  );
}

// ─────────────────────────────────────────────────────────────────────────
// OTP EMAILS (password reset + account verification)
// ─────────────────────────────────────────────────────────────────────────
//
// Both flows use a 6-digit numeric code, delivered in a generously-spaced,
// minimal-text layout so the code is immediately scannable.  Same
// table-based, inline-style posture as the invoice emails (Outlook/Gmail
// app safe).

export interface OtpEmailContext {
  recipientEmail: string;
  code: string; // 6 digits, e.g. "482019"
  /** CLAIM_EMAIL OTP only: sender org + amount shown in the copy. */
  orgLegalName?: string;
  amount?: string;
}

/**
 * Formats the 6-digit OTP into two spaced groups of 3 for readability,
 * e.g. "482019" → "482 019".  Keeps digits visually close but gives the
 * eye a break — the goal is instant copy/read, not an eyechart.
 */
function formatOtpDisplay(code: string): string {
  if (code.length !== 6) return code;
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

type OtpKind = "reset" | "verify" | "claim";

function claimOtpBodyLine(ctx: OtpEmailContext): string {
  const from = ctx.orgLegalName?.trim() || "Comparta";
  const amount = ctx.amount ? `${formatMoneyEmail(ctx.amount)} USDC ` : "USDC ";
  return `Enter the 6-digit code below to verify this email and claim ${amount}sent by ${from}.`;
}

/**
 * Shared skeleton for OTP emails.  `kind` switches:
 *   - "reset":    heading "Reset your Comparta password", body hint about the code expiring, no action suggested beyond entering it
 *   - "verify":   heading "Verify your email", body welcoming them and confirming the code is for their new account
 *   - "claim":    heading "Verify your email to claim", proves control of the email a CompartaClaim was sent to
 */
function buildOtpEmailHtml(
  ctx: OtpEmailContext,
  kind: OtpKind
): string {
  const displayCode = formatOtpDisplay(ctx.code);

  const heading =
    kind === "reset"
      ? "Reset your password"
      : kind === "verify"
        ? "Verify your email"
        : "Verify your email to claim";

  const eyebrow =
    kind === "reset"
      ? "Password reset"
      : kind === "verify"
        ? "Welcome to Comparta"
        : "Claim verification";

  // One short, clear paragraph — no wall of text.
  const bodyLine =
    kind === "reset"
      ? "Enter the 6-digit code below to set a new password for your Comparta account."
      : kind === "verify"
        ? "Enter the 6-digit code below to confirm your email address and finish creating your account."
        : claimOtpBodyLine(ctx);

  const expiryHint = "This code expires in 15 minutes and can only be used once.";
  const footerLine =
    kind === "reset"
      ? "If you didn't request a password reset, you can safely ignore this email."
      : kind === "verify"
        ? "If you didn't create a Comparta account, you can safely ignore this email."
        : "If you didn't request this code, you can safely ignore this email — your claim stays safe until the sender reclaims it.";

  const pillTone = kind === "reset" ? "warning" : kind === "verify" ? "info" : "success";

  const content = `${emailPill(eyebrow, pillTone)}${emailHeading(
    heading
  )}${emailParagraph(bodyLine)}${emailCodeCard(displayCode)}${emailParagraph(
    expiryHint,
    "muted"
  )}`;

  return renderEmailLayout({
    title: heading,
    previewText: `${heading} — ${displayCode}`,
    contentHtml: content,
    footerHtml: `${escapeHtml(footerLine)}<br /><a href="${BRAND_HOME_URL}" target="_blank" rel="noopener noreferrer" style="color:#2A5CE6;text-decoration:none;">Comparta</a>`,
  });
}

function buildOtpEmailText(
  ctx: OtpEmailContext,
  kind: OtpKind
): string {
  const subject =
    kind === "reset"
      ? "Your Comparta password reset code"
      : kind === "verify"
        ? "Verify your Comparta email"
        : "Your Comparta claim code";

  const body =
    kind === "reset"
      ? `Your 6-digit password reset code for Comparta:

${ctx.code}

This code expires in 15 minutes and can only be used once.

If you didn't request a password reset, you can safely ignore this email.

— Comparta`
      : kind === "verify"
        ? `Welcome to Comparta. Your 6-digit email verification code:

${ctx.code}

This code expires in 15 minutes and can only be used once.

If you didn't create a Comparta account, you can safely ignore this email.

— Comparta`
        : `Your 6-digit code to verify this email and claim USDC on Comparta:

${ctx.code}

${claimOtpBodyLine(ctx)}

This code expires in 15 minutes and can only be used once.

If you didn't request this code, you can safely ignore this email.

— Comparta`;

  return `${subject}

${body}`;
}

/** Shared low-level send.  Best-effort, never throws on failure. Returns whether Resend accepted it. */
async function sendOtpEmail(
  ctx: OtpEmailContext,
  kind: OtpKind,
  idempotencyKey: string
): Promise<boolean> {
  if (!resend) {
    const label =
      kind === "reset"
        ? "password-reset OTP"
        : kind === "verify"
          ? "email-verification OTP"
          : "claim email OTP";
    console.log(
      `[notify] RESEND_API_KEY not set - would email ${label} ${ctx.code} to ${ctx.recipientEmail}`
    );
    return false;
  }

  const subject =
    kind === "reset"
      ? `Your Comparta password reset code: ${ctx.code}`
      : kind === "verify"
        ? `Verify your Comparta email: ${ctx.code}`
        : `Your Comparta claim code: ${ctx.code}`;

  const category =
    kind === "reset"
      ? "password-reset-otp"
      : kind === "verify"
        ? "email-verification-otp"
        : "claim-email-otp";

  const { data, error } = await resend.emails.send({
    from: getEmailSender("transactional").from,
    replyTo: getEmailSender("transactional").replyTo,
    to: [ctx.recipientEmail],
    subject,
    html: buildOtpEmailHtml(ctx, kind),
    text: buildOtpEmailText(ctx, kind),
    // idempotencyKey,
    tags: [{ name: "category", value: category }],
  });

  if (error) {
    console.error(
      `[notify] resend failed for OTP email (${kind}) to ${ctx.recipientEmail}`,
      error
    );
    return false;
  }

  console.log(
    `[notify] OTP email (${kind}) sent to ${ctx.recipientEmail} (id=${data?.id ?? "?"})`
  );
  return true;
}


// ─────────────────────────────────────────────────────────────────────────
// PAYMENT LINK — payment received (merchant / receiver)
// ─────────────────────────────────────────────────────────────────────────


function buildPaymentReceivedEmailHtml(ctx: PaymentReceivedEmailContext): string {
  const amountLine = `${formatMoneyEmail(ctx.amount)} ${ctx.currency}`;
  const when = formatDateEmail(ctx.confirmedAt);
  const desc = ctx.description?.trim() || "Payment link";
  const methodLabel =
    ctx.method === "WALLET"
      ? "Wallet"
      : ctx.method === "TRANSFER"
        ? "Bank transfer"
        : "Card / bank";
  const reference = `${ctx.paymentId.slice(0, 8)}…${ctx.paymentId.slice(-4)}`;

  const content = `${emailPill("Payment received", "success")}${emailHeading(
    `You received ${amountLine}`
  )}${emailParagraph(
    `A payment for ${ctx.orgLegalName || "your business"} has been confirmed on Comparta.`
  )}${emailAmountCard({
    label: "Amount",
    value: amountLine,
  })}${emailMetaTable([
    { label: "For", value: desc },
    { label: "Confirmed", value: when },
    { label: "Method", value: methodLabel },
    { label: "Reference", value: reference, mono: true },
  ])}${emailButton({ label: "View in Comparta", url: ctx.dashboardUrl })}`;

  return renderEmailLayout({
    title: `You received ${amountLine}`,
    previewText: `${amountLine} payment received from ${ctx.orgLegalName}`,
    contentHtml: content,
    footerHtml: `You're receiving this because a payment was confirmed on your <a href="${BRAND_HOME_URL}" target="_blank" rel="noopener noreferrer" style="color:#2A5CE6;text-decoration:none;">Comparta</a> account.`,
  });
}

function buildPaymentReceivedEmailText(ctx: PaymentReceivedEmailContext): string {
  return `Payment received — ${formatMoneyEmail(ctx.amount)} ${ctx.currency}

    For: ${ctx.description?.trim() || "Payment link"}
    Confirmed: ${formatDateEmail(ctx.confirmedAt)}
    Method: ${ctx.method}
    Reference: ${ctx.paymentId}

    ${ctx.dashboardUrl}

    - Comparta`;
  }

/** Emails the merchant (OWNER/ADMIN) when a payment-link payment is confirmed. Best-effort. */
export async function sendPaymentReceivedEmail(ctx: PaymentReceivedEmailContext): Promise<void> {
  if (!ctx.recipientEmails.length) {
    console.log(`[notify] no recipient emails for payment ${ctx.paymentId}`);
    return;
  }
  if (!resend) {
    console.log(
      `[notify] RESEND_API_KEY not set - would email payment ${ctx.paymentId} to ${ctx.recipientEmails.join(", ")}`
    );
    return;
  }

  const subject = `Payment received: ${formatMoneyEmail(ctx.amount)} ${ctx.currency}`;

  const { data, error } = await resend.emails.send({
    from: getEmailSender("transactional").from,
    replyTo: getEmailSender("transactional").replyTo,
    to: ctx.recipientEmails,
    subject,
    html: buildPaymentReceivedEmailHtml(ctx),
    text: buildPaymentReceivedEmailText(ctx),
    tags: [
      { name: "category", value: "payment-link-received" },
      { name: "payment_id", value: ctx.paymentId },
    ],
  });

  if (error) {
    console.error(`[notify] resend failed for payment ${ctx.paymentId}`, error);
    return;
  }
  console.log(
    `[notify] payment ${ctx.paymentId} emailed to ${ctx.recipientEmails.join(", ")} (id=${data?.id ?? "?"})`
  );
}

/** Sent when a user clicks "Forgot password" and enters their email. */
export async function sendPasswordResetOtpEmail(ctx: OtpEmailContext): Promise<void> {
  // idempotency: (email + truncated-to-minute timestamp) so the same user
  // hammering "resend" within 60s shares the idempotency key and Resend
  // (if idempotency is re-enabled above) won't double-send the same code
  // minute-windowed email.
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const idemKey = `otp/password-reset/${ctx.recipientEmail}/${minuteBucket}`;
  await sendOtpEmail(ctx, "reset", idemKey);
}

/** Sent immediately after a brand-new credentials account is created, to confirm ownership. */
export async function sendEmailVerificationOtpEmail(ctx: OtpEmailContext): Promise<void> {
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const idemKey = `otp/email-verification/${ctx.recipientEmail}/${minuteBucket}`;
  await sendOtpEmail(ctx, "verify", idemKey);
}

// ─────────────────────────────────────────────────────────────────────────
// EMAIL CLAIMS (CompartaClaim escrow)
// ─────────────────────────────────────────────────────────────────────────

/** Sent when a recipient asks for a CLAIM_EMAIL OTP on the public claim page. */
export async function sendClaimOtpEmail(ctx: OtpEmailContext): Promise<boolean> {
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const idemKey = `otp/claim/${ctx.recipientEmail}/${minuteBucket}`;
  return sendOtpEmail(ctx, "claim", idemKey);
}

export interface ClaimEmailContext {
  recipientEmail: string;
  orgLegalName: string;
  /** Decimal USDC amount, e.g. "25.00". */
  amount: string;
  /** https://<app>/claim/<claimId>#<linkKeyPrivate> — or without the fragment for the verify-email CTA. */
  claimUrl: string;
  expiresAt: Date;
  memo?: string | null;
  /** True only when claimUrl carries the link private key in its fragment. */
  includesLinkKey: boolean;
}

function formatClaimExpiry(d: Date): string {
  return `${d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  })} UTC`;
}

function buildClaimEmailHtml(ctx: ClaimEmailContext): string {
  const amountLine = `${formatMoneyEmail(ctx.amount)} USDC`;
  const from = ctx.orgLegalName.trim() || "A Comparta business";
  const expiry = formatClaimExpiry(ctx.expiresAt);

  const heading = `${from} sent you ${amountLine}`;
  const intro = ctx.includesLinkKey
    ? "Your money is waiting. Open your claim link and choose any wallet address to receive it — no Comparta account needed, and you don't pay any gas."
    : "Your money is waiting. Open your claim page, verify this email with a 6-digit code, and choose any wallet address to receive it — no Comparta account needed.";

  const metaRows: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: "From", value: from },
    { label: "Expires", value: expiry },
  ];
  if (ctx.memo?.trim()) metaRows.push({ label: "Note", value: ctx.memo.trim() });

  const content = `${emailPill("USDC waiting", "success")}${emailHeading(
    heading
  )}${emailParagraph(intro)}${emailAmountCard({
    label: "Amount",
    value: amountLine,
  })}${emailMetaTable(metaRows)}${emailButton({
    label: ctx.includesLinkKey ? "Claim your USDC" : "Verify email & claim",
    url: ctx.claimUrl,
  })}${emailParagraph(
    ctx.includesLinkKey
      ? "This claim link works like cash — anyone who opens it can claim the money, so keep it to yourself. Unclaimed transfers return to the sender after the expiry date."
      : "Unclaimed transfers return to the sender after the expiry date.",
    "muted"
  )}`;

  return renderEmailLayout({
    title: heading,
    previewText: `${amountLine} from ${from} — claim it to any wallet`,
    contentHtml: content,
    footerHtml: `You're receiving this because ${escapeHtml(
      from
    )} sent you USDC through <a href="${BRAND_HOME_URL}" target="_blank" rel="noopener noreferrer" style="color:#2A5CE6;text-decoration:none;">Comparta</a>. If this wasn't meant for you, you can ignore this email.`,
  });
}

function buildClaimEmailText(ctx: ClaimEmailContext): string {
  const amountLine = `${formatMoneyEmail(ctx.amount)} USDC`;
  const from = ctx.orgLegalName.trim() || "A Comparta business";
  const expiry = formatClaimExpiry(ctx.expiresAt);
  const note = ctx.memo?.trim() ? `\nNote: ${ctx.memo.trim()}\n` : "";

  return `${from} sent you ${amountLine}

Claim it to any wallet address here:
${ctx.claimUrl}

From: ${from}
Expires: ${expiry}${note}
${
    ctx.includesLinkKey
      ? "This claim link works like cash — anyone who opens it can claim the money, so keep it to yourself."
      : "You'll verify this email with a 6-digit code before choosing your payout wallet."
  }
Unclaimed transfers return to the sender after the expiry date.

— Comparta`;
}

/**
 * Emails the recipient of a newly funded (or recovered) email claim. Returns
 * true when Resend accepted the message; never throws.
 */
export async function sendClaimEmail(ctx: ClaimEmailContext): Promise<boolean> {
  const amountLine = `${formatMoneyEmail(ctx.amount)} USDC`;
  const from = ctx.orgLegalName.trim() || "Comparta";

  if (!resend) {
    console.log(
      `[notify] RESEND_API_KEY not set - would email claim (${amountLine} from ${from}) to ${ctx.recipientEmail}`
    );
    return false;
  }

  try {
    const { data, error } = await resend.emails.send({
      from: getEmailSender("transactional").from,
      replyTo: getEmailSender("transactional").replyTo,
      to: [ctx.recipientEmail],
      subject: `${from} sent you ${amountLine} on Comparta`,
      html: buildClaimEmailHtml(ctx),
      text: buildClaimEmailText(ctx),
      tags: [{ name: "category", value: "claim-invite" }],
    });

    if (error) {
      console.error(
        `[notify] resend failed for claim email to ${ctx.recipientEmail}`,
        error
      );
      return false;
    }
    console.log(
      `[notify] claim email sent to ${ctx.recipientEmail} (id=${data?.id ?? "?"})`
    );
    return true;
  } catch (err) {
    console.error(`[notify] claim email threw for ${ctx.recipientEmail}`, err);
    return false;
  }
}