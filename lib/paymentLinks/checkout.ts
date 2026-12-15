// lib/paymentLinks/checkout.ts
//
// Public, unauthenticated checkout flow for /pay/[slug]. Three entry
// points, mirroring lib/invoices/service.ts's public/private split:
//   - getPublicPaymentLink(slug)   -> what the checkout page renders
//   - startWalletCheckout(...)     -> "pay from an existing wallet" path
//   - startCardCheckout(...)       -> "pay with card/bank" path (Circle
//                                      Payments API)
//   - startTransferCheckout(...)   -> "pay with transfer" path (Paj FIAT
//                                      collection, NGN virtual account)
//
// Every start*Checkout function creates a PENDING PaymentLinkPayment row
// BEFORE any money moves - this is the correlation anchor the two
// settlement paths use to close the loop (see lib/paymentLinks/
// reconciliation.ts for the wallet path, app/api/webhooks/circle-payments/
// route.ts for the card path).

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { toSmallestUnit, toDecimalString } from "@/lib/circle/amount";
import { createHostedCardPayment } from "@/lib/circle/payments";
import { createWalletForPaymentLinkPayment } from "@/lib/circle/wallets";
import { createPajPayment, getPajRates } from "@/lib/paj/api";
import { PajApiError } from "@/lib/paj/client";
import { isPajConfigured } from "@/lib/paj/config";
import {
  isPajAmountLimitMessage,
  pajPaymentLimitMessage,
} from "@/lib/paj/errors";
import { ensurePajWebhookRegistered } from "@/lib/paj/webhookConfig";
import { PAJ_CURRENCY, PAJ_NGN_BANK_NAME } from "@/lib/config/pajChains";
import type { PaymentLink, Prisma } from "@/app/generated/prisma/client";

export class PaymentLinkNotPayableError extends Error {
  constructor(message: string, public readonly code: PaymentLinkNotPayableCode) {
    super(message);
    this.name = "PaymentLinkNotPayableError";
  }
}

export type PaymentLinkNotPayableCode = "NOT_FOUND" | "PAUSED" | "EXPIRED" | "USED_UP";

export class CheckoutValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckoutValidationError";
  }
}

export class TransferCheckoutError extends Error {
  constructor(
    message: string,
    public readonly status = 502,
    public readonly code = "PAJ_ERROR"
  ) {
    super(message);
    this.name = "TransferCheckoutError";
  }
}

// Minimum for an open-amount payer-entered amount - same floor as
// payment link creation, prevents a $0.00/negative "payment".
const MIN_AMOUNT_SMALLEST_UNIT = 1n;

export interface PublicPaymentLinkView {
  id: string;
  slug: string;
  orgLegalName: string;
  description: string | null;
  type: "FIXED_AMOUNT" | "OPEN_AMOUNT";
  amount: string | null; // decimal string; null for OPEN_AMOUNT
  payable: boolean;
  unavailableReason: PaymentLinkNotPayableCode | null;
  // Filled in when !payable AND the most recent session for this link is
  // in a terminal state (CONFIRMED / FAILED / WRONG_AMOUNT_REFUNDED). Lets
  // the pay page show a proper result screen when a payer re-opens the
  // link URL after completing a checkout (same-tab SSE state doesn't
  // survive a refresh/tab-close).
  lastSession: {
    status: "PENDING" | "CONFIRMED" | "FAILED" | "WRONG_AMOUNT_REFUNDED" | "SWEEPING" | null;
    amountPaid: string | null;
    amountExpected: string | null;
    failureReason: string | null;
    confirmedAt: string | null;
  } | null;
}

/**
 * Loads the checkout page's data. Never throws for an unpayable link
 * (paused/expired/used-up/not-found) - those are ordinary states the
 * checkout page renders a friendly message for, not an error condition.
 * Only genuinely malformed input (nonexistent slug format issues aren't a
 * thing - slugs are opaque) or infra failures throw.
 *
 * Lazily flips a time-expired ACTIVE link to EXPIRED on read, same
 * self-healing pattern as lib/invoices/service.ts#recordInvoiceViewed -
 * the periodic sweep (jobs/paymentLinkExpiry.worker.ts) exists for links
 * nobody ever visits again, not as the only mechanism.
 */
export async function getPublicPaymentLink(slug: string): Promise<PublicPaymentLinkView> {
  const link = await prisma.paymentLink.findUnique({
    where: { slug },
    include: {
      organization: { select: { legalName: true } },
      paymentSessions: {
        take: 1,
        orderBy: { createdAt: "desc" },
        select: {
          status: true,
          amountPaid: true,
          amountExpected: true,
          failureReason: true,
          confirmedAt: true,
        },
      },
    },
  });

  if (!link) {
    return {
      id: "",
      slug,
      orgLegalName: "",
      description: null,
      type: "FIXED_AMOUNT",
      amount: null,
      payable: false,
      unavailableReason: "NOT_FOUND",
      lastSession: null,
    };
  }

  const effectiveStatus = await lazilyExpireIfNeeded(link);

  const unavailableReason: PaymentLinkNotPayableCode | null =
    effectiveStatus === "PAUSED"
      ? "PAUSED"
      : effectiveStatus === "EXPIRED"
        ? "EXPIRED"
        : link.maxUses !== null && link.useCount >= link.maxUses
          ? "USED_UP"
          : null;

  const rawLast = link.paymentSessions[0] ?? null;
  const lastSession: PublicPaymentLinkView["lastSession"] = rawLast
    ? {
        status: rawLast.status as NonNullable<PublicPaymentLinkView["lastSession"]>["status"],
        amountPaid: rawLast.amountPaid !== null ? toDecimalString(rawLast.amountPaid) : null,
        amountExpected: toDecimalString(rawLast.amountExpected),
        failureReason: rawLast.failureReason,
        confirmedAt: rawLast.confirmedAt ? rawLast.confirmedAt.toISOString() : null,
      }
    : null;

  return {
    id: link.id,
    slug: link.slug,
    orgLegalName: link.organization.legalName,
    description: link.description,
    type: link.type,
    amount: link.amount !== null ? toDecimalString(link.amount) : null,
    payable: unavailableReason === null,
    unavailableReason,
    lastSession,
  };
}

async function lazilyExpireIfNeeded(link: PaymentLink): Promise<PaymentLink["status"]> {
  if (link.status !== "ACTIVE") return link.status;
  const timeExpired = link.expiresAt !== null && link.expiresAt <= new Date();
  if (!timeExpired) return link.status;

  await prisma.paymentLink.update({ where: { id: link.id }, data: { status: "EXPIRED" } }).catch(() => {
    // Best-effort - a concurrent request may have already flipped it, or
    // the sweep job beat us to it. Either way the caller treats it as
    // expired regardless of whether this particular write landed.
  });
  return "EXPIRED";
}

/** Shared payability + amount-resolution logic for both checkout-start paths. */
async function loadPayableLink(slug: string, amountInput: string | undefined): Promise<{ link: PaymentLink; amountExpected: bigint }> {
  const link = await prisma.paymentLink.findUnique({ where: { slug } });
  if (!link) throw new PaymentLinkNotPayableError("This payment link doesn't exist.", "NOT_FOUND");

  const status = await lazilyExpireIfNeeded(link);
  if (status === "PAUSED") {
    throw new PaymentLinkNotPayableError("This payment link isn't accepting payments right now.", "PAUSED");
  }
  if (status === "EXPIRED") {
    throw new PaymentLinkNotPayableError("This payment link has expired.", "EXPIRED");
  }
  if (link.maxUses !== null && link.useCount >= link.maxUses) {
    throw new PaymentLinkNotPayableError("This payment link has already been used.", "USED_UP");
  }

  if (link.type === "FIXED_AMOUNT") {
    // amount is guaranteed non-null for FIXED_AMOUNT by createPaymentLink's
    // validation - non-null assertion documents that invariant rather
    // than silently coalescing.
    return { link, amountExpected: link.amount! };
  }

  // OPEN_AMOUNT: payer supplies the amount, validated here - this is the
  // "payer enters $0 or a negative number" edge case from the spec.
  if (!amountInput || !amountInput.trim()) {
    throw new CheckoutValidationError("Enter an amount to pay.");
  }
  let smallest: bigint;
  try {
    smallest = toSmallestUnit(amountInput);
  } catch {
    throw new CheckoutValidationError(`"${amountInput}" isn't a valid USDC amount.`);
  }
  if (smallest < MIN_AMOUNT_SMALLEST_UNIT) {
    throw new CheckoutValidationError("Amount must be greater than zero.");
  }
  return { link, amountExpected: smallest };
}

export interface StartWalletCheckoutInput {
  slug: string;
  /** Required for OPEN_AMOUNT links; ignored (link.amount is authoritative) for FIXED_AMOUNT. */
  amount?: string;
  /** Optional - the payer's wallet address, if the client already knows it pre-signature. */
  payerIdentifier?: string;
}

export interface WalletCheckoutSession {
  paymentLinkPaymentId: string;
  payToAddress: string;
  chain: string;
  amountExpected: string; // decimal string
}

/**
 * Starts the wallet path: reserves a PaymentLinkPayment row, then
 * provisions a single-purpose Circle deposit wallet for this session's
 * exact amount. That wallet's own address - never the merchant's
 * treasury wallet.arcAddress - is what's returned to the payer. Once
 * app/api/webhooks/circle/route.ts observes a deposit there, it's swept
 * to the treasury and the session confirmed (see
 * lib/paymentLinks/reconciliation.ts#reconcileDepositWalletPayment) -
 * this fetch of the treasury wallet here is only to fail fast if the org
 * has none configured yet; the sweep destination is re-resolved at
 * settlement time.
 */
export async function startWalletCheckout(input: StartWalletCheckoutInput): Promise<WalletCheckoutSession> {
  const { link, amountExpected } = await loadPayableLink(input.slug, input.amount);

  const wallet = await prisma.wallet.findFirst({ where: { orgId: link.orgId } });
  if (!wallet) {
    throw new PaymentLinkNotPayableError(
      "This merchant's wallet isn't set up yet - try again later.",
      "NOT_FOUND"
    );
  }

  const session = await prisma.paymentLinkPayment.create({
    data: {
      paymentLinkId: link.id,
      method: "WALLET",
      amountExpected,
      payerIdentifier: input.payerIdentifier?.trim() || null,
      status: "PENDING",
    },
  });

  try {
    const deposit = await createWalletForPaymentLinkPayment(session.id);

    await prisma.paymentLinkPayment.update({
      where: { id: session.id },
      data: {
        depositWalletId: deposit.circleWalletId,
        depositAddress: deposit.arcAddress,
      },
    });

    return {
      paymentLinkPaymentId: session.id,
      payToAddress: deposit.arcAddress,
      chain: deposit.chain,
      amountExpected: toDecimalString(amountExpected),
    };
  } catch (err) {
    await prisma.paymentLinkPayment.update({
      where: { id: session.id },
      data: { status: "FAILED", failureReason: "Failed to provision a deposit wallet with Circle." },
    });
    console.error(`[paymentLinks] Circle deposit-wallet creation failed for ${session.id}`, err);
    throw err;
  }
}

export interface StartCardCheckoutInput {
  slug: string;
  amount?: string;
  payerEmail?: string;
}

export interface CardCheckoutSession {
  paymentLinkPaymentId: string;
  circlePaymentId: string;
  hostedCheckoutUrl: string;
  amountExpected: string;
}

/**
 * Starts the card/bank path: reserves a PaymentLinkPayment row, then asks
 * Circle's Payments API for a hosted checkout session that ultimately
 * settles as USDC into this org's Arc wallet. Idempotency here is on
 * PaymentLinkPayment.id itself (generated server-side, one per attempt) -
 * every retry from a slow/flaky client is a fresh session by design,
 * exactly like abandoning a checkout tab and reopening it.
 */
export async function startCardCheckout(input: StartCardCheckoutInput): Promise<CardCheckoutSession> {
  const { link, amountExpected } = await loadPayableLink(input.slug, input.amount);

  const wallet = await prisma.wallet.findFirst({ where: { orgId: link.orgId } });
  if (!wallet) {
    throw new PaymentLinkNotPayableError(
      "This merchant's wallet isn't set up yet - try again later.",
      "NOT_FOUND"
    );
  }

  const session = await prisma.paymentLinkPayment.create({
    data: {
      paymentLinkId: link.id,
      method: "CARD",
      amountExpected,
      payerIdentifier: input.payerEmail?.trim().toLowerCase() || null,
      status: "PENDING",
    },
  });

  const idempotencyKey = randomUUID();

  try {
    const circlePayment = await createHostedCardPayment({
      amount: toDecimalString(amountExpected),
      destinationAddress: wallet.arcAddress,
      chain: wallet.chain,
      idempotencyKey,
      payerEmail: input.payerEmail,
      metadata: { paymentLinkPaymentId: session.id, paymentLinkId: link.id },
    });

    await prisma.paymentLinkPayment.update({
      where: { id: session.id },
      data: { circlePaymentId: circlePayment.circlePaymentId, idempotencyKey },
    });

    return {
      paymentLinkPaymentId: session.id,
      circlePaymentId: circlePayment.circlePaymentId,
      hostedCheckoutUrl: circlePayment.hostedCheckoutUrl,
      amountExpected: toDecimalString(amountExpected),
    };
  } catch (err) {
    await prisma.paymentLinkPayment.update({
      where: { id: session.id },
      data: { status: "FAILED", failureReason: "Failed to start card/bank checkout with Circle." },
    });
    console.error(`[paymentLinks] Circle Payments API session creation failed for ${session.id}`, err);
    throw err;
  }
}

export interface StartTransferCheckoutInput {
  slug: string;
  amount?: string;
  payerIdentifier?: string;
}

export interface TransferCheckoutSession {
  paymentLinkPaymentId: string;
  accountNumber: string;
  accountName: string | null;
  bankName: string | null;
  /** Exact naira amount to send (Paj's totalAmount, including its fee). */
  amountNgn: string;
  amountExpected: string;
  expiresAt: string | null;
}

/** Paj may send an ISO string or a unix timestamp; normalise to ISO. */
function normalizePajExpiry(value: string | number | undefined | null): string | null {
  if (value === undefined || value === null || value === "") return null;
  const ms =
    typeof value === "number"
      ? value > 1e12
        ? value
        : value * 1000
      : new Date(value).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Starts the Nigerian bank-transfer path: converts the link's USDC amount
 * to naira at Paj's live rate, opens a Paj FIAT payment, and returns the
 * virtual account the payer must fund.
 *
 * Paj settles the payment via its payment webhook
 * (app/api/webhooks/paj/route.ts -> applyPajPaymentWebhook), which confirms
 * this PaymentLinkPayment row and PAID-transitions any attached invoice.
 */
export async function startTransferCheckout(
  input: StartTransferCheckoutInput
): Promise<TransferCheckoutSession> {
  const { link, amountExpected } = await loadPayableLink(input.slug, input.amount);

  if (!isPajConfigured()) {
    throw new TransferCheckoutError(
      "Bank transfers aren't configured yet.",
      503,
      "PAJ_UNAVAILABLE"
    );
  }

  let rate: number;
  try {
    const rates = await getPajRates(PAJ_CURRENCY);
    rate = Number(rates.onRampRate.rate);
  } catch (err) {
    console.error("[paymentLinks] couldn't load Paj rate for transfer checkout", err);
    throw new TransferCheckoutError(
      "Couldn't load today's exchange rate. Try again.",
      502,
      "PAJ_RATE_ERROR"
    );
  }
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new TransferCheckoutError(
      "Couldn't load today's exchange rate. Try again.",
      502,
      "PAJ_RATE_ERROR"
    );
  }

  const usdcAmount = Number(toDecimalString(amountExpected));
  const ngnAmount = Math.ceil(usdcAmount * rate);
  if (!Number.isFinite(ngnAmount) || ngnAmount <= 0) {
    throw new TransferCheckoutError("Couldn't work out the naira amount.", 422, "INVALID_AMOUNT");
  }

  const session = await prisma.paymentLinkPayment.create({
    data: {
      paymentLinkId: link.id,
      method: "TRANSFER",
      amountExpected,
      payerIdentifier: input.payerIdentifier?.trim() || null,
      status: "PENDING",
    },
  });

  try {
    // Point the key's paymentWebhookURL at this deployment before the
    // payment can settle, so its confirmation is signed and delivered.
    await ensurePajWebhookRegistered();

    const payment = await createPajPayment({
      amount: ngnAmount,
      method: "FIAT",
      currency: PAJ_CURRENCY,
    });

    if (!payment.fiat?.accountNumber) {
      throw new TransferCheckoutError(
        "Paj didn't return an account to pay.",
        502,
        "PAJ_UPSTREAM_ERROR"
      );
    }

    const expiresAt = normalizePajExpiry(payment.expiresAt);

    await prisma.paymentLinkPayment.update({
      where: { id: session.id },
      data: {
        pajPaymentId: payment.id,
        // Store the create response for re-display on the checkout page;
        // expiresAt is normalised so the poll route can compare it directly.
        pajPayment: { ...payment, expiresAt } as unknown as Prisma.InputJsonValue,
      },
    });

    return {
      paymentLinkPaymentId: session.id,
      accountNumber: payment.fiat.accountNumber,
      accountName: payment.fiat.accountName ?? null,
      bankName: payment.fiat.bank?.name?.trim() || PAJ_NGN_BANK_NAME,
      amountNgn: String(payment.totalAmount),
      amountExpected: toDecimalString(amountExpected),
      expiresAt,
    };
  } catch (err) {
    const limitExceeded =
      err instanceof PajApiError &&
      (err.status === 400 || err.status === 422 || err.status === 429) &&
      isPajAmountLimitMessage(err.message);

    await prisma.paymentLinkPayment.update({
      where: { id: session.id },
      data: {
        status: "FAILED",
        failureReason: limitExceeded
          ? "Payment exceeded Paj's limit."
          : "Failed to start bank transfer with Paj.",
      },
    });
    console.error(`[paymentLinks] Paj payment creation failed for ${session.id}`, err);
    if (err instanceof PajApiError) {
      if (limitExceeded) {
        throw new TransferCheckoutError(
          pajPaymentLimitMessage(),
          422,
          "PAJ_LIMIT_EXCEEDED"
        );
      }
      throw new TransferCheckoutError(
        err.status === 401
          ? "Paj rejected our API credentials."
          : err.message,
        502,
        "PAJ_UPSTREAM_ERROR"
      );
    }
    throw err;
  }
}