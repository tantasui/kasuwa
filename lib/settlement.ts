/**
 * After a buyer pays, the agent finishes the job:
 *   0. Deposit payments: sweep the deposit address into the agent wallet (tagged).
 *   1. Firm Textile FX quote: exactly the order's naira amount of cNGN, paid in USD₮.
 *   2. Approve (if needed) + swap on Textile — tagged.
 *   3. Transfer the cNGN to the seller's payout wallet — tagged.
 * Every step is written to the order so the receipt page (and the seller via MCP)
 * can see it. Safe to call again on an order that stopped halfway, and safe to
 * call concurrently: a KV lock lets only one run per order at a time, and each
 * step is skipped once its transaction hash is saved.
 */
import { formatUnits, parseUnits } from "viem";
import { TOKENS } from "./config";
import { withLock } from "./db";
import { notify } from "./notify";
import { sweepDeposit } from "./deposit";
import { shortBeyond } from "./money";
import { agentAccount, erc20Balance, transferTagged } from "./chain";
import { getOrder, getStore, saveOrder, type Order } from "./store";
import { executeQuote, receivedInTx, requestFirmQuote } from "./textile";

/** A late deposit no longer covers the conversion by more than this: refund instead. */
export const LATE_SHORT_REFUND_BPS = 500;

export class LatePaymentShortError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LatePaymentShortError";
  }
}

const DONE: Order["status"][] = ["completed", "awaiting_payment", "expired", "underpaid", "refund_pending", "refunded"];

export async function settleOrder(orderId: string): Promise<Order> {
  const result = await withLock(`settle:${orderId}`, 300, () => run(orderId));
  return result ?? (await getOrder(orderId))!;
}

async function run(orderId: string): Promise<Order> {
  const order = await getOrder(orderId);
  if (!order) throw new Error(`Order ${orderId} not found`);
  if (DONE.includes(order.status)) return order;

  const store = await getStore(order.storeSlug);
  if (!store) throw new Error(`Store ${order.storeSlug} not found`);
  const agent = agentAccount().address;
  const cngnNeeded = parseUnits(String(order.totalNgn), TOKENS.CNGN.decimals);

  notify("paid", order); // once per order (deduplicated), never awaited

  try {
    // ── Step 0: deposit payments are swept into the agent wallet first ──
    if (order.payment?.method === "deposit" && !order.deposit?.sweepTx) {
      order.status = "converting";
      await saveOrder(order);
      await sweepDeposit(order);
    }

    // ── Step 1+2: convert USD₮ → cNGN on Textile FX (skip if already done) ──
    if (!order.conversion?.swapTx) {
      order.status = "converting";
      await saveOrder(order, `Requesting a Textile FX quote for ₦${order.totalNgn.toLocaleString()} of cNGN`);

      const firm = await requestFirmQuote(TOKENS.USDT.address, TOKENS.CNGN.address, {
        buyAmount: cngnNeeded.toString(),
      });
      if (firm.status !== "quoted") {
        throw new Error(`Textile returned no quote (${firm.reason ?? "unknown"}). Retry shortly.`);
      }
      const takerPays = BigInt(firm.quote.takerPays);
      // A deposit that arrived after the price lock was priced at the old rate.
      const paidAt = order.payment?.paidAt ? Date.parse(order.payment.paidAt) : 0;
      if (order.payment?.method === "deposit" && paidAt > Date.parse(order.expiresAt) && order.payment.amount) {
        const received = BigInt(order.payment.amount);
        if (shortBeyond(received, takerPays, LATE_SHORT_REFUND_BPS)) {
          throw new LatePaymentShortError(
            `Paid after the price lock: ${formatUnits(received, 6)} USD₮ no longer covers ₦${order.totalNgn.toLocaleString()} ` +
              `(now ${formatUnits(takerPays, 6)} USD₮). The payment will be refunded.`,
          );
        }
        if (received < takerPays) {
          await saveOrder(
            order,
            `Late payment is ${formatUnits(takerPays - received, 6)} USD₮ short at today's rate; the agent covers it so the seller still gets the full price`,
          );
        }
      }
      const usdtBal = await erc20Balance(TOKENS.USDT.address, agent);
      if (usdtBal < takerPays) {
        throw new Error(
          `Agent wallet has ${formatUnits(usdtBal, 6)} USD₮ but the quote needs ${formatUnits(takerPays, 6)}. ` +
            `Top up the agent wallet with a little USD₮ as float, then retry.`,
        );
      }
      order.conversion = {
        rfqId: firm.rfqId,
        usdtIn: formatUnits(takerPays, 6),
        cngnOut: formatUnits(BigInt(firm.quote.buyAmount), TOKENS.CNGN.decimals),
      };
      await saveOrder(
        order,
        `Quote ${firm.rfqId}: ${order.conversion.usdtIn} USD₮ → ₦${Number(order.conversion.cngnOut).toLocaleString()} cNGN`,
      );

      const { approvalTx, swapTx } = await executeQuote(firm);
      order.conversion.approvalTx = approvalTx;
      order.conversion.swapTx = swapTx;
      await saveOrder(order, `Converted on Textile FX (tx ${swapTx})`);
    }

    // ── Step 3: pay the seller in cNGN ──
    if (!order.payout) {
      order.status = "paying_seller";
      await saveOrder(order);
      const received = await receivedInTx(order.conversion!.swapTx as `0x${string}`, TOKENS.CNGN.address, agent);
      // Pay exactly the order amount (exact-output quote), capped by what actually arrived.
      const amount = received > 0n && received < cngnNeeded ? received : cngnNeeded;
      const bal = await erc20Balance(TOKENS.CNGN.address, agent);
      if (bal < amount) throw new Error(`Agent holds ${formatUnits(bal, 6)} cNGN, needs ${formatUnits(amount, 6)}.`);
      const tx = await transferTagged(TOKENS.CNGN.address, store.payoutAddress, amount);
      order.payout = { txHash: tx, cngnAmount: formatUnits(amount, TOKENS.CNGN.decimals) };
      await saveOrder(order, `Paid ₦${Number(order.payout.cngnAmount).toLocaleString()} cNGN to ${store.name} (tx ${tx})`);
    }

    order.status = "completed";
    order.error = undefined;
    await saveOrder(order, "Done: seller paid in naira");
    notify("payout", order);
    return order;
  } catch (e) {
    order.status = "needs_attention";
    order.error = (e as Error).message;
    order.settleAttempts = (order.settleAttempts ?? 0) + 1;
    if (e instanceof LatePaymentShortError) order.error = `late_payment_short: ${order.error}`;
    await saveOrder(order, `Stopped: ${order.error}`);
    return order;
  }
}
