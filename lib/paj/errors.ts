// lib/paj/errors.ts
//
// Classifies Paj error messages without leaking raw upstream wording to users.
// Paj documents 429 as "a limit was reached", but amount caps can also come
// back as 400 validation messages, so we inspect the message case-insensitively.

import { formatNaira } from "@/lib/config/pajChains";
import { getPajOnrampLimits } from "./config";

/**
 * True when a Paj error message looks like an amount/per-order limit rejection
 * (as opposed to a rate limit or an unrelated validation error).
 */
export function isPajAmountLimitMessage(
  message: string | null | undefined
): boolean {
  const text = message?.trim();
  if (!text) return false;

  // Rate limiting is a different condition with its own message.
  if (/too many requests|rate[ -]?limit/i.test(text)) return false;

  const mentionsLimit =
    /\b(max(imum)?|limit|exceed(s|ed)?|too\s+(large|high|big))\b/i.test(text) ||
    (/\b(greater|more)\s+than\b|\babove\b/i.test(text) &&
      /(ngn|naira|₦|\d{3,})/i.test(text));
  const mentionsAmount =
    /(amount|deposit|order|pay|naira|ngn|₦|\d)/i.test(text);

  return mentionsLimit && mentionsAmount;
}

/** Friendly, cap-aware message for an onramp/deposit limit rejection. */
export function pajOnrampLimitMessage(): string {
  const { maxPerOrderNgn } = getPajOnrampLimits();
  return `Paj's limit is ${formatNaira(maxPerOrderNgn)} per deposit.`;
}

/** Friendly message for a Paj invoice/payment-link collection limit rejection. */
export function pajPaymentLimitMessage(): string {
  return "Paj's limit was exceeded for this payment — split the total into smaller payments or contact support.";
}
