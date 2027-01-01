// lib/circle/amount.ts
//
// USDC has 6 decimals on its ERC-20 interface. Internally (Postgres, the
// ledger) every amount is a bigint in the smallest unit ("micro-USDC") to
// avoid float rounding bugs. Circle's API speaks decimal strings ("12.34").
//
// Arc note: native USDC (gas accounting / msg.value / eth_getBalance) uses
// standard EVM 18-decimal precision for the same underlying balance exposed
// by the 6-decimal ERC-20 predeploy. Circle can therefore report amounts with
// more than 6 decimal places; use toSmallestUnitRounded() for those
// system-reported values and keep toSmallestUnit() strict for user input.
//
// These helpers are the only place that conversion should happen - never
// sprinkle Number() math on money anywhere else in the codebase.

const USDC_DECIMALS = 6;
const USDC_SCALE = 10n ** BigInt(USDC_DECIMALS);

export function toSignedDecimalString(amount: bigint): string {
  return amount < 0n ? `-${toDecimalString(-amount)}` : toDecimalString(amount);
}
/** bigint micro-USDC -> decimal string Circle's API expects, e.g. "12.34" or "10" */
export function toDecimalString(amount: bigint): string {
  if (amount < 0n) throw new Error("toDecimalString: amount must be >= 0");
  
  const whole = amount / USDC_SCALE;
  const frac = amount % USDC_SCALE;
  
  // Pad fraction to the native token scale
  let fracStr = frac.toString().padStart(USDC_DECIMALS, "0");
  
  // Remove all trailing zeros from the fractional string
  fracStr = fracStr.replace(/0+$/, "");
  
  // If the fractional component is completely zero, return just the whole number string
  if (fracStr === "") {
    return whole.toString(); // "1000000n" safely becomes "1" instead of "1.000000"
  }
  
  return `${whole.toString()}.${fracStr}`;
}


/** decimal string ("12.34") or plain integer string -> bigint micro-USDC */
export function toSmallestUnit(decimal: string): bigint {
  const trimmed = decimal.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`toSmallestUnit: invalid decimal amount "${decimal}"`);
  }
  const parts = trimmed.split(".");
  const wholePart = parts[0] ?? "0";
  const fracPart = parts[1] ?? "";
  if (fracPart.length > USDC_DECIMALS) {
    throw new Error(
      `toSmallestUnit: "${decimal}" has more than ${USDC_DECIMALS} decimal places`
    );
  }
  const paddedFrac = fracPart.padEnd(USDC_DECIMALS, "0");
  return BigInt(wholePart) * USDC_SCALE + BigInt(paddedFrac || "0");
}

/**
 * Like toSmallestUnit, but for amounts reported by Circle / Gateway /
 * App Kit rather than typed by a user. Circle can return more precision
 * than USDC's 6-decimal ledger unit (e.g. "0.039252901"), so excess
 * decimals are rounded half-up to the nearest micro-USDC instead of
 * rejecting the whole webhook / balance read.
 *
 * User-supplied amounts should keep using toSmallestUnit's strict
 * 6-decimal check.
 */
export function toSmallestUnitRounded(decimal: string): bigint {
  const trimmed = decimal.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`toSmallestUnitRounded: invalid decimal amount "${decimal}"`);
  }
  const parts = trimmed.split(".");
  const wholePart = parts[0] ?? "0";
  const fracPart = parts[1] ?? "";
  const keptFrac = fracPart.slice(0, USDC_DECIMALS).padEnd(USDC_DECIMALS, "0");
  const nextDigit = fracPart.charAt(USDC_DECIMALS);

  let smallest = BigInt(wholePart) * USDC_SCALE + BigInt(keptFrac || "0");
  if (nextDigit >= "5") smallest += 1n;
  return smallest;
}

export function isPositive(amount: bigint): boolean {
  return amount > 0n;
}
