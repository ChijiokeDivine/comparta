// lib/paj/api.ts
//
// Typed wrappers for the Paj endpoints Comparta uses. Rates and the bank
// list are cached briefly because both are read on every modal open and
// change slowly.

import { pajRequest } from "./client";
import type {
  CreateKycLinkInput,
  CreateKycSessionInput,
  CreateOfframpOrderInput,
  CreateOnrampOrderInput,
  CreatePaymentInput,
  PajBank,
  PajBankAccount,
  PajKycCustomer,
  PajKycLink,
  PajKycSession,
  PajPayment,
  PajRates,
  PajTransaction,
  PajWebhookConfig,
  PajWebhookTestResult,
} from "./types";

const RATE_TTL_MS = 30_000;
const BANK_TTL_MS = 6 * 60 * 60 * 1000;

const rateCache = new Map<string, { at: number; value: PajRates }>();
let bankCache: { at: number; value: PajBank[] } | null = null;

export async function getPajRates(currency = "NGN"): Promise<PajRates> {
  const cached = rateCache.get(currency);
  if (cached && Date.now() - cached.at < RATE_TTL_MS) return cached.value;

  const rates = await pajRequest<PajRates>("/pub/v2/rate", {
    query: { currency },
  });
  rateCache.set(currency, { at: Date.now(), value: rates });
  return rates;
}

/** All Nigerian banks, sorted A→Z. Cached for six hours. */
export async function listPajBanks(search?: string): Promise<PajBank[]> {
  if (!bankCache || Date.now() - bankCache.at > BANK_TTL_MS) {
    const banks = await pajRequest<PajBank[]>("/pub/v2/bank", {
      query: { country: "NG" },
    });
    bankCache = {
      at: Date.now(),
      value: [...banks].sort((a, b) => a.name.localeCompare(b.name)),
    };
  }
  const q = search?.trim().toLowerCase();
  if (!q) return bankCache.value;
  return bankCache.value.filter((bank) => bank.name.toLowerCase().includes(q));
}

export async function registerPajBankAccount(input: {
  bankCode: string;
  accountNumber: string;
}): Promise<PajBankAccount> {
  return pajRequest<PajBankAccount>("/pub/v2/bank-account", {
    method: "POST",
    body: input,
  });
}

export async function createPajOnrampOrder(
  input: CreateOnrampOrderInput
): Promise<PajTransaction> {
  return pajRequest<PajTransaction>("/pub/v2/onramp", {
    method: "POST",
    body: input,
  });
}

export async function createPajOfframpOrder(
  input: CreateOfframpOrderInput
): Promise<PajTransaction> {
  return pajRequest<PajTransaction>("/pub/v2/offramp", {
    method: "POST",
    body: input,
  });
}

/** Opens a naira collection and returns the virtual account to pay. */
export async function createPajPayment(
  input: CreatePaymentInput
): Promise<PajPayment> {
  return pajRequest<PajPayment>("/pub/v2/payment", {
    method: "POST",
    body: input,
  });
}

export async function getPajTransaction(id: string): Promise<PajTransaction | null> {
  return pajRequest<PajTransaction>(`/pub/v2/transaction/${encodeURIComponent(id)}`, {
    allowNotFound: true,
  });
}

// ── Per-user KYC ─────────────────────────────────────────────────────────
// Every call here must originate from a server route. Never log or persist
// the request body of createPajKycSession (contains BVN/NIN) or
// verifyPajKycOtp (contains the OTP code).

export async function createPajKycSession(
  input: CreateKycSessionInput
): Promise<PajKycSession> {
  return pajRequest<PajKycSession>("/pub/v2/kyc/sessions", {
    method: "POST",
    body: input,
  });
}

/**
 * Creates a Paj Compliance hosted verification link. This is the only flow
 * that lets someone who lost the phone on their BVN/NIN record verify with a
 * different Nigerian number (the direct session API always codes the phone on
 * the ID's record). Never log the returned URL.
 */
export async function createPajKycLink(
  input: CreateKycLinkInput
): Promise<PajKycLink> {
  return pajRequest<PajKycLink>("/pub/v2/kyc/links", {
    method: "POST",
    body: input,
  });
}

export async function verifyPajKycOtp(
  sessionId: string,
  otp: string
): Promise<PajKycSession> {
  return pajRequest<PajKycSession>(
    `/pub/v2/kyc/sessions/${encodeURIComponent(sessionId)}/verify-otp`,
    { method: "POST", body: { otp } }
  );
}

export async function resendPajKycOtp(sessionId: string): Promise<PajKycSession> {
  return pajRequest<PajKycSession>(
    `/pub/v2/kyc/sessions/${encodeURIComponent(sessionId)}/resend-otp`,
    { method: "POST" }
  );
}

export async function getPajKycSession(sessionId: string): Promise<PajKycSession | null> {
  return pajRequest<PajKycSession>(
    `/pub/v2/kyc/sessions/${encodeURIComponent(sessionId)}`,
    { allowNotFound: true }
  );
}

export async function getPajKycCustomer(
  externalUserId: string
): Promise<PajKycCustomer | null> {
  return pajRequest<PajKycCustomer>(
    `/pub/v2/customers/${encodeURIComponent(externalUserId)}`,
    { allowNotFound: true }
  );
}

/**
 * Points the API key's ramp webhook at `rampWebhookURL` and returns the full
 * configuration, including the key's `webhookSecret`. Paj only exposes the
 * secret here, so registration is also how Comparta obtains it.
 *
 * Sending the URL already configured is a no-op that still returns the secret.
 */
export async function updatePajWebhooks(input: {
  rampWebhookURL?: string;
  paymentWebhookURL?: string;
  kycWebhookURL?: string;
}): Promise<PajWebhookConfig> {
  return pajRequest<PajWebhookConfig>("/pub/v2/webhook", {
    method: "PATCH",
    body: input,
  });
}

/**
 * Asks Paj to POST a signed sample order to the key's ramp webhook. Nothing
 * is created; the result reports whether our endpoint answered 2xx.
 */
export async function testPajWebhook(
  type: "RAMP" = "RAMP"
): Promise<PajWebhookTestResult> {
  return pajRequest<PajWebhookTestResult>("/pub/v2/webhook/test", {
    method: "POST",
    query: { type },
  });
}
