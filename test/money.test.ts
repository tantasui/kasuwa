import { describe, expect, it } from "vitest";
import { classifyDeposit, feeReserveUsdt, minAccepted, shortBeyond } from "../lib/money";

const usdt = (s: string) => BigInt(Math.round(Number(s) * 1e6)); // test helper only

describe("tolerance and payment math (6-decimal atomic units, BigInt)", () => {
  it("accepts up to 3% under the price", () => {
    expect(minAccepted(2_100_000n, 300)).toBe(2_037_000n);
    expect(classifyDeposit(2_037_000n, 2_100_000n, 300).kind).toBe("paid");
    expect(classifyDeposit(2_036_999n, 2_100_000n, 300).kind).toBe("underpaid");
  });
  it("rounds the minimum up, never down", () => {
    expect(minAccepted(1n, 300)).toBe(1n);
    expect(minAccepted(1_000_001n, 300)).toBe(970_001n);
  });
  it("reports what is still missing against the full price", () => {
    const s = classifyDeposit(usdt("1.5"), usdt("2.1"), 300);
    expect(s).toEqual({ kind: "underpaid", received: 1_500_000n, missing: 600_000n });
  });
  it("treats nothing as none", () => {
    expect(classifyDeposit(0n, 2_100_000n, 300).kind).toBe("none");
  });
  it("flags overpayment above 10% and computes the excess", () => {
    expect(classifyDeposit(2_310_000n, 2_100_000n, 300).kind).toBe("paid"); // exactly +10%
    expect(classifyDeposit(2_310_001n, 2_100_000n, 300)).toEqual({ kind: "overpaid", received: 2_310_001n, excess: 210_001n });
  });
  it("detects a late payment more than 5% short", () => {
    expect(shortBeyond(1_900_000n, 2_000_000n, 500)).toBe(false); // exactly 5% short
    expect(shortBeyond(1_899_999n, 2_000_000n, 500)).toBe(true);
    expect(shortBeyond(2_100_000n, 2_000_000n, 500)).toBe(false);
  });
  it("converts 18-decimal fee-currency gas cost to USD₮ atomic, rounding up", () => {
    expect(feeReserveUsdt(150_000n, 18_000_000_000n)).toBe(2_700n); // 0.0027 USD₮
    expect(feeReserveUsdt(1n, 1n)).toBe(1n);
  });
});
