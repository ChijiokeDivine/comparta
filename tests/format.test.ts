import { describe, expect, it } from "vitest";
import { formatUsdcExact } from "@/app/invoices/_components/format";

describe("formatUsdcExact", () => {
  it("never rounds sub-cent drift away", () => {
    // The wallet bug that motivated this helper: 0.086344 used to render
    // as "0.08" via formatMoney(), hiding the actual ledger position.
    expect(formatUsdcExact("0.086344")).toBe("0.086344");
    expect(formatUsdcExact("0.080000")).toBe("0.08");
  });

  it("groups large amounts and trims trailing zeros", () => {
    expect(formatUsdcExact("1234567.123456")).toBe("1,234,567.123456");
    expect(formatUsdcExact("10.500000")).toBe("10.5");
    expect(formatUsdcExact("0.000000")).toBe("0");
  });

  it("keeps the sign for negative drift values", () => {
    expect(formatUsdcExact("-0.001712")).toBe("-0.001712");
  });
});
