/**
 * Refunds in USD₮ from the agent wallet (always tagged).
 *
 * Where a refund goes, safest first:
 *   1. the refund address the buyer gave,
 *   2. the x402 payer (a wallet that signed for this exact order),
 *   3. the deposit's sender, unless it looks like an exchange hot wallet:
 *      exchange deposits arrive from shared hot wallets, and money sent back
 *      there is not credited to the buyer.
 * With no safe address the order goes to `refund_pending` until the buyer sets one
 * (order page or the MCP tool `set_refund_address`).
 */
import { getAddress, type Address } from "viem";
import { TOKENS, isAddress } from "./config";
import { publicClient, transferTagged } from "./chain";
import { scanDepositTransfers, sweepDeposit } from "./deposit";
import { notify } from "./notify";
import { getOrder, saveOrder, type Order } from "./store";

/** A sender with this many outgoing transactions is treated as an exchange hot wallet. */
const HOT_WALLET_NONCE = 1_000;

async function looksLikeExchange(address: Address): Promise<boolean> {
  try {
    if ((await publicClient.getCode({ address }))?.length) return true; // contracts: never refund blindly
    return (await publicClient.getTransactionCount({ address })) >= HOT_WALLET_NONCE;
  } catch {
    return true; // unsure → don't send
  }
}

export async function refundTarget(order: Order): Promise<Address | undefined> {
  if (order.refundAddress && isAddress(order.refundAddress)) return getAddress(order.refundAddress);
  if (order.payment?.method === "x402" && order.payment.payer && isAddress(order.payment.payer)) {
    return getAddress(order.payment.payer);
  }
  const sender = order.deposit?.senders?.length === 1 ? order.deposit.senders[0] : undefined;
  if (sender && isAddress(sender) && !(await looksLikeExchange(getAddress(sender)))) return getAddress(sender);
  return undefined;
}

/** What a full refund returns: what actually reached the agent wallet. */
export function refundableAmount(order: Order): bigint {
  if (order.payment?.method === "deposit") return BigInt(order.deposit?.swept ?? order.payment.amount ?? "0");
  return BigInt(order.payment?.amount ?? order.usdtAmount);
}

/**
 * Send a refund (or mark it pending). `full` refunds close the order as `refunded`;
 * partial ones (an overpayment's excess) leave the order's status alone.
 */
export async function refundOrder(order: Order, opts: { reason: string; amount?: bigint; full: boolean }): Promise<Order> {
  // Deposit funds must reach the agent wallet before they can be returned.
  if (order.payment?.method === "deposit" && order.deposit && !order.deposit.sweepTx) {
    await sweepDeposit(order);
  }
  const amount = opts.amount ?? refundableAmount(order);
  if (amount <= 0n) throw new Error("Nothing to refund.");
  const to = await refundTarget(order);
  if (!to) {
    if (opts.full) order.status = "refund_pending";
    order.refunds = [...(order.refunds ?? []), { reason: opts.reason, amount: amount.toString(), at: new Date().toISOString() }];
    await saveOrder(order, `Refund of ${fmt(amount)} USD₮ owed (${opts.reason}), waiting for a refund address`);
    return order;
  }
  const txHash = await transferTagged(TOKENS.USDT.address, to, amount);
  order.refunds = [
    ...(order.refunds ?? []).filter((r) => r.txHash || r.reason !== opts.reason),
    { reason: opts.reason, amount: amount.toString(), to, txHash, at: new Date().toISOString() },
  ];
  if (opts.full) {
    order.status = "refunded";
    order.error = undefined;
  }
  await saveOrder(order, `Refunded ${fmt(amount)} USD₮ to ${to} (${opts.reason}, tx ${txHash})`);
  if (opts.full) notify("refund", order);
  return order;
}

/** Below this a stray deposit is not worth a sweep and a refund (0.05 USD₮). */
export const MIN_STRAY_REFUND = 50_000n;

/**
 * Money that reached an order's deposit address but can't pay for the order:
 * a second payment on an order already paid by x402, or a short deposit that was
 * never topped up. Sweep it, then send it back (or mark it pending).
 */
export async function refundStrayDeposit(order: Order, reason: string, full: boolean): Promise<Order> {
  if (!order.deposit) throw new Error("This order has no deposit address.");
  if (!order.deposit.senders?.length) {
    const scan = await scanDepositTransfers(order.deposit.address as Address, order.deposit.fromBlock).catch(() => null);
    if (scan) order.deposit.senders = scan.senders;
  }
  if (full) {
    // The deposit is the order's only payment: record it so the refund goes back the way it came.
    order.payment = { method: "deposit", amount: order.deposit.received, payer: order.deposit.senders?.[0] };
    return refundOrder(order, { reason, full: true });
  }
  await sweepDeposit(order);
  const amount = BigInt(order.deposit.swept ?? "0");
  order.duplicatePayments = [
    ...(order.duplicatePayments ?? []),
    { method: "deposit", payer: order.deposit.senders?.[0], amount: amount.toString(), refundTx: "pending" },
  ];
  // Refund address, else the x402 payer (the buyer's own signing wallet), else a non-exchange sender.
  const to = await refundTarget(order);
  if (!to) {
    order.refunds = [...(order.refunds ?? []), { reason, amount: amount.toString(), at: new Date().toISOString() }];
    order.duplicatePayments.at(-1)!.refundTx = undefined;
    await saveOrder(order, `Refund of ${fmt(amount)} USD₮ owed (${reason}), waiting for a refund address`);
    return order;
  }
  const txHash = await transferTagged(TOKENS.USDT.address, to, amount);
  order.duplicatePayments.at(-1)!.refundTx = txHash;
  order.refunds = [...(order.refunds ?? []), { reason, amount: amount.toString(), to, txHash, at: new Date().toISOString() }];
  await saveOrder(order, `Refunded ${fmt(amount)} USD₮ to ${to} (${reason}, tx ${txHash})`);
  return order;
}

/** Retry refunds that were waiting for an address. */
export async function retryPendingRefund(order: Order): Promise<Order> {
  const pending = (order.refunds ?? []).filter((r) => !r.txHash);
  if (!pending.length) return order;
  const to = await refundTarget(order);
  if (!to) return order;
  for (const r of pending) {
    const txHash = await transferTagged(TOKENS.USDT.address, to, BigInt(r.amount));
    r.to = to;
    r.txHash = txHash;
    await saveOrder(order, `Refunded ${fmt(BigInt(r.amount))} USD₮ to ${to} (${r.reason}, tx ${txHash})`);
  }
  if (order.status === "refund_pending") {
    order.status = "refunded";
    notify("refund", order);
  }
  await saveOrder(order);
  return order;
}

const fmt = (v: bigint) => (Number(v) / 1e6).toFixed(6).replace(/0+$/, "").replace(/\.$/, "");

const LOCKED: Order["status"][] = ["refunded", "completed"];

/**
 * Record a buyer's refund address. If a refund is already waiting, returns a
 * `retry` to send it (callers run it after responding).
 */
export async function setRefundAddress(orderId: string, address: string) {
  const order = await getOrder(orderId);
  if (!order) throw new Error("Order not found.");
  if (!isAddress(address.trim())) throw new Error("Refund address must be a 0x… Celo address (42 characters).");
  if (LOCKED.includes(order.status) && !order.refunds?.some((r) => !r.txHash)) {
    throw new Error("This order is finished; there is nothing to refund.");
  }
  order.refundAddress = getAddress(address.trim());
  await saveOrder(order, "Buyer set a refund address");
  const waiting = order.status === "refund_pending" || order.refunds?.some((r) => !r.txHash);
  return { order, retry: waiting ? () => retryPendingRefund(order) : undefined };
}
