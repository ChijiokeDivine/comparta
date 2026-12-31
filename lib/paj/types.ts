// lib/paj/types.ts
//
// Wire types for the Paj v2 API (https://docs.paj.cash). Only the fields
// Comparta reads are listed; Paj may return more. Amounts are whole units
// ("25" means 25 USDC / ₦25), never smallest-unit integers.

export type PajCurrencyCode = "NGN" | "GHS" | "TZS" | "KES" | "ZAR" | "USD";

export type PajRateType = "onRamp" | "offRamp";

export interface PajRate {
  id: string;
  rate: number;
  type: PajRateType;
  baseCurrency: PajCurrencyCode;
  targetCurrency: string;
  createdAt: string | number;
}

export interface PajRates {
  onRampRate: PajRate;
  offRampRate: PajRate;
}

export interface PajBank {
  id: string;
  name: string;
  code: string;
  country: string;
  logo?: string | null;
}

export interface PajBankAccount {
  id: string;
  accountName: string;
  accountNumber: string;
  bank: string;
  /** Solana address that pays this bank account. */
  address: string;
  /** EVM address shared by every supported EVM chain (may be absent briefly). */
  evmAddress?: string;
}

export type PajChainCode =
  | "SOLANA"
  | "MONAD"
  | "ETHEREUM"
  | "BSC"
  | "BASE"
  | "ARC"
  | "ZCASH"
  | "SUI"
  | "NEAR"
  | "TON"
  | "ROBINHOOD";

/** Paj's order states. `PAID` is tolerated for older payloads. */
export type PajTransactionStatus =
  | "INIT"
  | "PAID"
  | "PROCESSING"
  | "COMPLETED"
  | "ERROR";

export type PajTransactionType = "ON_RAMP" | "OFF_RAMP";

export interface PajTransaction {
  id: string;
  address?: string;
  signature?: string;
  mint: string;
  currency: PajCurrencyCode;
  amount: number;
  usdcAmount?: number;
  fiatAmount: number;
  sender?: string;
  recipient?: string;
  rate: number;
  status: PajTransactionStatus;
  transactionType: PajTransactionType;
  createdAt: string;
  // Onramp virtual-account details.
  accountNumber?: string;
  accountName?: string;
  bank?: string;
  fee?: number;
  chain?: PajChainCode;
}

export type PajPaymentStatus =
  | "INIT"
  | "AWAITING"
  | "PROCESSING"
  | "SUCCESSFUL"
  | "EXPIRED"
  | "ERROR";

export interface PajPaymentFiat {
  currency: PajCurrencyCode;
  /** Virtual account number to fund the payment. */
  accountNumber: string;
  accountName?: string;
  /** Present on the create response; not repeated on the payment socket. */
  bank?: PajBank;
}

/** A naira collection opened with POST /pub/v2/payment (method=FIAT). */
export interface PajPayment {
  id: string;
  method: "FIAT" | "TOKEN";
  status: PajPaymentStatus;
  /** Requested amount, in whole units of the currency. */
  amount: number | string;
  fee?: number;
  /** What the payer must fund: amount + fee. Equal to amount when fee is 0. */
  totalAmount: number | string;
  receivedAmount?: number;
  usdcAmount?: number;
  expiresAt?: string | number;
  fiat?: PajPaymentFiat;
}

export interface CreatePaymentInput {
  amount: number;
  method: "FIAT";
  currency: PajCurrencyCode;
}

export interface CreateOnrampOrderInput {
  fiatAmount: number;
  currency: PajCurrencyCode;
  recipient: string;
  mint: string;
  chain: PajChainCode;
  webhookURL?: string;
  /** Stable per-user ID verified through Paj KYC. Required when KYC is on. */
  externalUserId?: string;
  businessUSDCFee?: number;
  customerId?: string;
}

export interface CreateOfframpOrderInput {
  accountNumber: string;
  bankCode: string;
  currency: PajCurrencyCode;
  amount: number;
  mint: string;
  chain: PajChainCode;
  webhookURL?: string;
  description?: string;
  businessUSDCFee?: number;
  customerId?: string;
}

export interface PajWebhookConfig {
  rampWebhookURL?: string;
  paymentWebhookURL?: string;
  kycWebhookURL?: string;
  checkoutWebhookURL?: string;
  /** Present on PATCH /pub/v2/webhook; the key's HMAC signing secret. */
  webhookSecret?: string;
}

export interface PajWebhookTestResult {
  url: string;
  delivered: boolean;
  durationMs: number;
  error?: string;
}

// ── Per-user KYC (https://docs.paj.cash/concepts/kyc) ────────────────────

export type PajKycWireStatus = "OTP_SENT" | "VERIFIED" | "IN_REVIEW" | "DECLINED";
export type PajKycWireDeclineCode =
  | "ID_NOT_VERIFIED"
  | "ATTEMPTS_EXCEEDED"
  | "ALREADY_LINKED";

export interface CreateKycSessionInput {
  externalUserId: string;
  /** BVN or NIN. Sent straight to Paj; never stored or logged. */
  idNumber: string;
  idType: "BVN" | "NIN";
  country: "NG";
}

export type PajKycLinkStatus =
  | "OPEN"
  | "VERIFIED"
  | "IN_REVIEW"
  | "DECLINED"
  | "EXPIRED";

export interface CreateKycLinkInput {
  externalUserId: string;
  /** Must be https. Where Paj sends the user once the hosted page is done. */
  callbackUrl: string;
}

/**
 * Paj Compliance hosted verification link. The `url` lets someone who no
 * longer has the phone on their BVN/NIN record verify with another Nigerian
 * number; treat it like a password and never log it.
 */
export interface PajKycLink {
  linkId: string;
  url: string;
  externalUserId: string;
  status: PajKycLinkStatus;
  expiresAt: string;
}

export interface PajKycSession {
  sessionId?: string;
  status: PajKycWireStatus;
  externalUserId: string;
  tier?: number;
  declineCode?: PajKycWireDeclineCode;
  expiresAt?: string;
  maskedPhone?: string;
}

export interface PajKycCustomer {
  externalUserId: string;
  status: PajKycWireStatus;
  tier?: number;
  declineCode?: PajKycWireDeclineCode;
  /** Present on VERIFIED; intentionally ignored so we never store PII. */
  bio?: unknown;
}

export interface PajKycWebhookPayload {
  event: "kyc.status_changed";
  externalUserId: string;
  status: PajKycWireStatus;
  tier?: number;
}

export interface PajOrderWebhookPayload {
  id: string;
  address?: string;
  signature?: string;
  mint: string;
  currency: PajCurrencyCode;
  amount: number;
  usdcAmount?: number;
  fiatAmount: number;
  sender?: string;
  recipient?: string;
  rate: number;
  status: PajTransactionStatus;
  transactionType: PajTransactionType;
  accountNumber?: string;
  accountName?: string;
  bank?: string;
  fee?: number;
  chain?: PajChainCode;
}
