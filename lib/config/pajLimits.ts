// lib/config/pajLimits.ts
//
// Client-safe Paj Cash limits and KYC prompt thresholds. Kept separate from
// lib/paj/config.ts so client components can import them without pulling in
// env/server code.
//
// Source: https://docs.paj.cash/concepts/onramp (maximum ₦50,000 per order,
// 1-hour payment window) and https://docs.paj.cash/concepts/kyc.

/**
 * Published standard maximum naira amount per Paj onramp order. If Paj has
 * agreed a custom per-order limit for your business, set
 * PAJ_ONRAMP_MAX_PER_ORDER_NGN to that whole-naira amount.
 */
export const PAJ_ONRAMP_MAX_PER_ORDER_NGN = 50_000;

/**
 * Amount above which the onramp UI proactively asks the user to verify
 * before continuing. Deposits at or below this amount still go through the
 * normal server flow, which returns KYC_REQUIRED if Paj requires it.
 */
export const PAJ_ONRAMP_VERIFY_ABOVE_NGN = 50_000;

/** How long Paj's virtual account stays payable after an order is opened. */
export const PAJ_ONRAMP_PAYMENT_WINDOW_MINUTES = 60;

export interface PajOnrampLimits {
  /** Effective per-order naira cap (custom env override or Paj's standard). */
  maxPerOrderNgn: number;
  /** Proactive in-flow verification prompt threshold. */
  verifyAboveNgn: number;
  /** True when maxPerOrderNgn comes from a custom cap, not the standard. */
  customLimit: boolean;
}
