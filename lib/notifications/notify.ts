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

/**
 * Shared skeleton for both OTP emails.  `kind` switches:
 *   - "reset":    heading "Reset your Comparta password", body hint about the code expiring, no action suggested beyond entering it
 *   - "verify":   heading "Verify your email", body welcoming them and confirming the code is for their new account
 */
function buildOtpEmailHtml(
  ctx: OtpEmailContext,
  kind: "reset" | "verify"
): string {
  const displayCode = formatOtpDisplay(ctx.code);

  const heading =
    kind === "reset"
      ? "Reset your password"
      : "Verify your email";

  const eyebrow = kind === "reset" ? "Password reset" : "Welcome to Comparta";

  // One short, clear paragraph — no wall of text.
  const bodyLine =
    kind === "reset"
      ? "Enter the 6-digit code below to set a new password for your Comparta account."
      : "Enter the 6-digit code below to confirm your email address and finish creating your account.";

  const expiryHint = "This code expires in 15 minutes and can only be used once.";
  const footerLine =
    kind === "reset"
      ? "If you didn't request a password reset, you can safely ignore this email."
      : "If you didn't create a Comparta account, you can safely ignore this email.";

  const content = `${emailPill(eyebrow, kind === "reset" ? "warning" : "info")}${emailHeading(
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
  kind: "reset" | "verify"
): string {
  const subject =
    kind === "reset"
      ? "Your Comparta password reset code"
      : "Verify your Comparta email";

  const body =
    kind === "reset"
      ? `Your 6-digit password reset code for Comparta:

${ctx.code}

This code expires in 15 minutes and can only be used once.

If you didn't request a password reset, you can safely ignore this email.

— Comparta`
      : `Welcome to Comparta. Your 6-digit email verification code:

${ctx.code}

This code expires in 15 minutes and can only be used once.

If you didn't create a Comparta account, you can safely ignore this email.

`;

  return `${subject}

${body}`;
}

/** Shared low-level send.  Best-effort, never throws on failure. */
async function sendOtpEmail(
  ctx: OtpEmailContext,
  kind: "reset" | "verify",
  idempotencyKey: string
): Promise<void> {
  if (!resend) {
    const label = kind === "reset" ? "password-reset OTP" : "email-verification OTP";
    console.log(
      `[notify] RESEND_API_KEY not set - would email ${label} ${ctx.code} to ${ctx.recipientEmail}`
    );
    return;
  }

  const subject =
    kind === "reset"
      ? `Your Comparta password reset code: ${ctx.code}`
      : `Verify your Comparta email: ${ctx.code}`;

  const { data, error } = await resend.emails.send({
    from: getEmailSender("transactional").from,
    replyTo: getEmailSender("transactional").replyTo,
    to: [ctx.recipientEmail],
    subject,
    html: buildOtpEmailHtml(ctx, kind),
    text: buildOtpEmailText(ctx, kind),
    // idempotencyKey,
    tags: [
      { name: "category", value: kind === "reset" ? "password-reset-otp" : "email-verification-otp" },
    ],
  });

  if (error) {
    console.error(
      `[notify] resend failed for OTP email (${kind}) to ${ctx.recipientEmail}`,
      error
    );
    return;
  }

  console.log(
    `[notify] OTP email (${kind}) sent to ${ctx.recipientEmail} (id=${data?.id ?? "?"})`
  );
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