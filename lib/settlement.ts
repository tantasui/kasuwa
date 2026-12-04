/**
 * After a buyer pays, the agent finishes the job:
 *   1. Firm Textile FX quote: exactly the order's naira amount of cNGN, paid in USD₮.
 *   2. Approve (if needed) + swap on Textile — tagged.
 *   3. Transfer the cNGN to the seller's payout wallet — tagged.
 * Every step is written to the order so the receipt page (and the seller via MCP)
 * can see it. Safe to call again on an order that stopped halfway.
 */
import { formatUnits, parseUnits } from "viem";
import { TOKENS } from "./config";
import { agentAccount, erc20Balance, transferTagged } from "./chain";
import { getOrder, getStore, saveOrder, type Order } from "./store";
import { executeQuote, receivedInTx, requestFirmQuote } from "./textile";

const running = new Set<string>();

export async function settleOrder(orderId: string): Promise<Order> {
  if (running.has(orderId)) return (await getOrder(orderId))!;
  running.add(orderId);
  try {
    return await run(orderId);
  } finally {
    running.delete(orderId);
  }
}

async function run(orderId: string): Promise<Order> {
  const order = await getOrder(orderId);
  if (!order) throw new Error(`Order ${orderId} not found`);
  if (order.status === "completed" || order.status === "awaiting_payment" || order.status === "expired") return order;

  const store = await getStore(order.storeSlug);
  if (!store) throw new Error(`Store ${order.storeSlug} not found`);
  const agent = agentAccount().address;
  const cngnNeeded = parseUnits(String(order.totalNgn), TOKENS.CNGN.decimals);

  try {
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
    return order;
  } catch (e) {
    order.status = "needs_attention";
    order.error = (e as Error).message;
    await saveOrder(order, `Stopped: ${order.error}`);
    return order;
  }
}
