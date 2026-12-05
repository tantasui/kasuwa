/**
 * The self-healing loop. Run every minute (POST /api/cron/tick, or in-process via
 * instrumentation.ts when ENABLE_INTERNAL_TICKER=true). A KV lock makes sure two
 * instances never tick at once.
 *
 *  a. watch open deposit orders (awaiting_payment / underpaid / expired, inside the late window)
 *  b. retry needs_attention orders with backoff: 2, 5, 10, 20, 30 min
 *  c. refund when settlement failed 6 times, a late payment is >5% short,
 *     an order was overpaid by >10% (the excess only), or it was paid twice
 */
import { TOKENS, config } from "./config";
import { transferTagged } from "./chain";
import { kv, withLock } from "./db";
import { checkDeposit, depositBalance, depositWindowOpen } from "./deposit";
import { classifyDeposit } from "./money";
import { MIN_STRAY_REFUND, refundOrder, refundStrayDeposit, retryPendingRefund } from "./refund";
import { settleOrder } from "./settlement";
import { getOrder, listOrders, listStores, saveOrder, type Order } from "./store";

export const RETRY_DELAYS_MIN = [2, 5, 10, 20, 30];
export const MAX_SETTLE_ATTEMPTS = 6;
/** After the late window closes, deposit addresses are still checked this long for stray money. */
const STRAY_WATCH_MS = 7 * 24 * 3_600_000;

export interface TickReport {
  ran: boolean;
  checked: number;
  paid: string[];
  retried: string[];
  refunded: string[];
  errors: { orderId: string; error: string }[];
}

/** When a needs_attention order may be retried, given how many attempts failed. */
export function nextRetryAt(order: Pick<Order, "updatedAt" | "settleAttempts">): number {
  const attempts = Math.max(1, order.settleAttempts ?? 1);
  const delay = RETRY_DELAYS_MIN[Math.min(attempts, RETRY_DELAYS_MIN.length) - 1];
  return Date.parse(order.updatedAt) + delay * 60_000;
}

export async function allOrders(): Promise<Order[]> {
  const ids = new Set(await kv.getList("orders:all"));
  const out: Order[] = [];
  for (const store of await listStores()) for (const o of await listOrders(store.slug)) ids.delete(o.id), out.push(o);
  for (const id of ids) {
    const o = await getOrder(id);
    if (o) out.push(o);
  }
  return out;
}

export async function tick(now = Date.now()): Promise<TickReport> {
  const report: TickReport = { ran: false, checked: 0, paid: [], retried: [], refunded: [], errors: [] };
  const result = await withLock("tick", 55, async () => {
    report.ran = true;
    for (const order of await allOrders()) {
      report.checked++;
      try {
        await handle(order, now, report);
      } catch (e) {
        report.errors.push({ orderId: order.id, error: (e as Error).message });
      }
    }
    return report;
  });
  return result ?? report;
}

async function handle(order: Order, now: number, report: TickReport) {
  // (a) deposits that may still arrive
  if (order.deposit && ["awaiting_payment", "underpaid", "expired"].includes(order.status) && depositWindowOpen(order, now)) {
    const { newlyPaid } = await checkDeposit(order.id);
    if (newlyPaid) {
      report.paid.push(order.id);
      await settleOrder(order.id);
    }
    return;
  }

  // (c) money stuck on a deposit address: a short deposit never topped up, or a
  // deposit to an order that x402 already paid
  if (order.deposit && !order.deposit.sweepTx && now <= Date.parse(order.expiresAt) + STRAY_WATCH_MS) {
    const closedUnpaid = ["awaiting_payment", "underpaid", "expired"].includes(order.status);
    const paidElsewhere = order.payment?.method === "x402";
    if (closedUnpaid || paidElsewhere) {
      const balance = await depositBalance(order.deposit.address as `0x${string}`);
      if (balance >= MIN_STRAY_REFUND) {
        order.deposit.received = balance.toString();
        await refundStrayDeposit(
          order,
          closedUnpaid ? "deposit too short and not topped up within 24h" : "second payment: order was already paid by wallet",
          closedUnpaid,
        );
        report.refunded.push(order.id);
        return;
      }
    }
  }

  // (c) money owed back: second payments, and refunds waiting for an address
  if (order.duplicatePayments?.some((d) => !d.refundTx && d.method === "x402")) {
    for (const d of order.duplicatePayments.filter((x) => !x.refundTx && x.method === "x402")) {
      const target = order.refundAddress ?? d.payer;
      if (!target) continue;
      d.refundTx = await transferTagged(TOKENS.USDT.address, target as `0x${string}`, BigInt(d.amount));
      await saveOrder(order, `Refunded a second ${d.method} payment of ${Number(d.amount) / 1e6} USD₮ (tx ${d.refundTx})`);
      report.refunded.push(order.id);
    }
  }
  if (order.status === "refund_pending" || order.refunds?.some((r) => !r.txHash)) {
    const after = await retryPendingRefund(order);
    if (after.status === "refunded") report.refunded.push(order.id);
    return;
  }

  // (b)/(c) stuck settlements
  if (order.status === "needs_attention") {
    if (order.error?.startsWith("late_payment_short")) {
      await refundOrder(order, { reason: "late payment no longer covers the price", full: true });
      report.refunded.push(order.id);
      return;
    }
    // Once the swap has run the USD₮ is already cNGN: keep retrying the payout instead of refunding.
    if ((order.settleAttempts ?? 0) >= MAX_SETTLE_ATTEMPTS && !order.conversion?.swapTx) {
      await refundOrder(order, { reason: `settlement failed ${order.settleAttempts} times`, full: true });
      report.refunded.push(order.id);
      return;
    }
    if (now >= nextRetryAt(order)) {
      report.retried.push(order.id);
      await settleOrder(order.id);
    }
    return;
  }

  // (c) overpaid deposits: refund the excess once the order is done
  if (order.status === "completed" && order.payment?.method === "deposit" && order.payment.amount) {
    const state = classifyDeposit(BigInt(order.payment.amount), BigInt(order.usdtAmount), config.depositToleranceBps);
    const already = order.refunds?.some((r) => r.reason === "overpayment");
    if (state.kind === "overpaid" && !already) {
      await refundOrder(order, { reason: "overpayment", amount: state.excess, full: false });
      report.refunded.push(order.id);
    }
  }
}
