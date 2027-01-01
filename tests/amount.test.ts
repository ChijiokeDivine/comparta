import { describe, expect, it } from "vitest";
import {
  toDecimalString,
  toSmallestUnit,
  toSmallestUnitRounded,
} from "@/lib/circle/amount";

describe("toSmallestUnitRounded", () => {
  it("handles Circle amounts with more than 6 decimal places", () => {
    // The real webhook amount that broke transactions.inbound processing.
    expect(toSmallestUnitRounded("0.039252901")).toBe(39_253n);
    expect(toDecimalString(toSmallestUnitRounded("0.039252901"))).toBe("0.039253");
  });

  it("rounds half-up and carries into the whole USDC", () => {
    expect(toSmallestUnitRounded("0.0000005")).toBe(1n);
    expect(toSmallestUnitRounded("1.9999995")).toBe(2_000_000n);
    expect(toSmallestUnitRounded("0.0000004")).toBe(0n);
  });

  it("matches strict parsing for 6-decimal and integer amounts", () => {
    expect(toSmallestUnitRounded("12.34")).toBe(toSmallestUnit("12.34"));
    expect(toSmallestUnitRounded("10")).toBe(10_000_000n);
    expect(toSmallestUnitRounded("0")).toBe(0n);
  });

  it("still rejects negative or malformed values", () => {
    expect(() => toSmallestUnitRounded("-1")).toThrow();
    expect(() => toSmallestUnitRounded("abc")).toThrow();
  });
});
