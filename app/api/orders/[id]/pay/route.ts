/**
 * x402-protected payment for one order. Works for both:
 *  - humans: the order page signs with their browser wallet (MiniPay, MetaMask…)
 *  - agents: any x402 v2 client (e.g. @x402/fetch) pointed at this URL
 * Once settled, the agent converts to cNGN and pays the seller in the background.
 * Digital goods are handed over in the response (`order.delivery`) as soon as payment settles.
 */
import { after } from "next/server";
import { consumeStock } from "@/lib/checkout";
import { settleOrder } from "@/lib/settlement";
import { buyerOrderView, getOrder, saveOrder } from "@/lib/store";
import { handleX402 } from "@/lib/x402";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function pay(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const order = await getOrder(id);
  if (!order) return Response.json({ error: "Order not found" }, { status: 404 });
  if (order.status === "underpaid") {
    return Response.json(
      { error: "Part of this order was paid to its deposit address. Send the rest there.", order: await buyerOrderView(order) },
      { status: 409 },
    );
  }
  if (order.status !== "awaiting_payment") {
    return Response.json({ message: "Order already paid", order: await buyerOrderView(order) }, { status: 200 });
  }
  if (Date.now() > Date.parse(order.expiresAt)) {
    order.status = "expired";
    await saveOrder(order, "Price lock expired before payment");
    return Response.json({ error: "This order's price lock expired. Start a new checkout." }, { status: 410 });
  }

  let outcome: Awaited<ReturnType<typeof handleX402>>;
  try {
    outcome = await handleX402(req, BigInt(order.usdtAmount), `MyShop AI order ${order.id}: ${order.productName}`);
  } catch (e) {
    console.error("[pay] x402 error:", e);
    return Response.json({ error: "Payment service unavailable, try again in a moment.", detail: (e as Error).message }, { status: 503 });
  }
  if (outcome.kind === "respond") return outcome.response;

  // Re-read in case of a concurrent request, then record the payment.
  const fresh = (await getOrder(id))!;
  if (fresh.status === "awaiting_payment") {
    fresh.status = "paid";
    fresh.payment = {
      method: "x402",
      txHash: outcome.txHash,
      payer: outcome.payer,
      amount: order.usdtAmount,
      paidAt: new Date().toISOString(),
    };
    await saveOrder(fresh, `Buyer paid ${Number(order.usdtAmount) / 1e6} USD₮ via x402 (tx ${outcome.txHash})`);
    await consumeStock(fresh);
    // Convert + pay the seller after responding, so the buyer isn't kept waiting.
    after(() => settleOrder(fresh.id).then(() => undefined));
  } else {
    // Paid twice (e.g. the deposit landed while this x402 payment settled): refund this one.
    fresh.duplicatePayments = [
      ...(fresh.duplicatePayments ?? []),
      { method: "x402", txHash: outcome.txHash, payer: outcome.payer, amount: order.usdtAmount },
    ];
    await saveOrder(fresh, `A second payment arrived via x402 (tx ${outcome.txHash}); it will be refunded`);
  }

  const view = await buyerOrderView(fresh);
  const message =
    fresh.kind === "digital"
      ? "Paid. Your digital item is in `order.delivery`. The seller is being paid in naira now."
      : "Paid. Converting to naira and paying the seller now.";
  return new Response(JSON.stringify({ message, order: view }), {
    status: 200,
    headers: { "content-type": "application/json", "PAYMENT-RESPONSE": outcome.paymentResponseHeader },
  });
}

export { pay as POST, pay as GET };
