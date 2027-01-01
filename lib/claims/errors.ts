// lib/claims/errors.ts
//
// Error type shared by the CompartaClaim (email / link USDC escrow) services
// and the API routes that wrap them. `code` is what route handlers map to
// HTTP statuses and what the UI switches on for friendly messages.

export type ClaimErrorCode =
  | "NOT_CONFIGURED"
  | "INVALID_INPUT"
  | "INVALID_EMAIL"
  | "INVALID_AMOUNT"
  | "INVALID_RECIPIENT"
  | "ACCOUNT_NOT_FOUND"
  | "NO_WALLET"
  | "INSUFFICIENT_BALANCE"
  | "INSUFFICIENT_ONCHAIN"
  | "PROVIDER_ERROR"
  | "LEDGER_FAILED"
  | "NOT_FOUND"
  | "NOT_ACTIVE"
  | "EXPIRED"
  | "NOT_EXPIRED"
  | "ALREADY_CLAIMED"
  | "ALREADY_RECLAIMED"
  | "ALREADY_IN_FLIGHT"
  | "INVALID_SIGNATURE"
  | "INVALID_CODE"
  | "INVALID_TOKEN"
  | "RATE_LIMITED";

export class ClaimError extends Error {
  constructor(
    message: string,
    public readonly code: ClaimErrorCode,
    public readonly cause?: unknown
  ) {
    super(message);
    this.name = "ClaimError";
  }
}

/** HTTP status mapping shared by the authed + public claim routes. */
export function claimErrorStatus(code: ClaimErrorCode): number {
  switch (code) {
    case "NOT_CONFIGURED":
      return 503;
    case "INVALID_INPUT":
    case "INVALID_EMAIL":
    case "INVALID_AMOUNT":
    case "INVALID_RECIPIENT":
      return 400;
    case "ACCOUNT_NOT_FOUND":
    case "NOT_FOUND":
      return 404;
    case "NOT_ACTIVE":
    case "EXPIRED":
    case "NOT_EXPIRED":
    case "ALREADY_CLAIMED":
    case "ALREADY_RECLAIMED":
    case "ALREADY_IN_FLIGHT":
      return 409;
    case "INVALID_SIGNATURE":
    case "INVALID_CODE":
    case "INVALID_TOKEN":
      return 401;
    case "RATE_LIMITED":
      return 429;
    case "INSUFFICIENT_BALANCE":
    case "INSUFFICIENT_ONCHAIN":
      return 422;
    case "PROVIDER_ERROR":
    case "LEDGER_FAILED":
    default:
      return 502;
  }
}
