/**
 * Payment math in USD₮ atomic units (6 decimals). BigInt only: no floats anywhere
 * money is compared or moved.
 */

const BPS = 10_000n;

/** Smallest deposit we accept for an order: amount minus the tolerance, rounded up. */
export function minAccepted(amount: bigint, toleranceBps: number): bigint {
  const keep = BPS - BigInt(toleranceBps);
  return (amount * keep + BPS - 1n) / BPS;
}

export type DepositState =
  | { kind: "none" }
  | { kind: "underpaid"; received: bigint; missing: bigint }
  | { kind: "paid"; received: bigint }
  | { kind: "overpaid"; received: bigint; excess: bigint };

/**
 * Classify what arrived at an order's deposit address.
 *  - within tolerance below the price, or anything up to +overpayBps above it → paid
 *  - more than overpayBps above the price → overpaid (the excess gets refunded)
 *  - below tolerance → underpaid (missing = what is still owed against the full price)
 */
export function classifyDeposit(
  received: bigint,
  amount: bigint,
  toleranceBps: number,
  overpayBps = 1_000,
): DepositState {
  if (received <= 0n) return { kind: "none" };
  if (received < minAccepted(amount, toleranceBps)) {
    return { kind: "underpaid", received, missing: amount - received };
  }
  const overLimit = (amount * (BPS + BigInt(overpayBps))) / BPS;
  if (received > overLimit) return { kind: "overpaid", received, excess: received - amount };
  return { kind: "paid", received };
}

/** True when `have` falls short of `need` by more than `bps`. */
export function shortBeyond(have: bigint, need: bigint, bps: number): boolean {
  if (have >= need) return false;
  return (need - have) * BPS > need * BigInt(bps);
}

/**
 * Most USD₮ a fee-currency transaction can cost. Celo prices fee-currency gas in
 * the adapter's 18-decimal units; USD₮ has 6, so divide by 10^12 (rounding up).
 */
export function feeReserveUsdt(gasLimit: bigint, maxFeePerGas18: bigint): bigint {
  const scale = 10n ** 12n;
  return (gasLimit * maxFeePerGas18 + scale - 1n) / scale;
}
