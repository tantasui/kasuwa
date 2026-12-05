/**
 * Seller emails through Resend (RESEND_API_KEY + EMAIL_FROM). A no-op when either
 * is unset or the store has no sellerEmail. Never throws and never blocks
 * settlement: callers fire it and move on. Each (order, event) is sent at most once.
 */
import { config } from "./config";
import { explorerTx } from "./chain";
import { kv } from "./db";
import { getStore, type Order } from "./store";

export type NotifyEvent = "paid" | "payout" | "refund";

export function emailEnabled(): boolean {
  return !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

const ngn = (n: number) => `₦${n.toLocaleString("en-NG")}`;

export function composeEmail(event: NotifyEvent, order: Order, storeName: string, dashboardUrl: string) {
  const item = `${order.quantity} × ${order.productName}`;
  const lines: string[] = [];
  let subject: string;
  if (event === "paid") {
    subject = `New order: ${item} (${ngn(order.totalNgn)})`;
    lines.push(`${order.buyer.name} paid for ${item} at ${storeName}.`, "Kasuwa is converting it to naira and will pay your wallet in a moment.");
    if ((order.kind ?? "physical") === "physical") {
      lines.push("", "Deliver to:", order.buyer.name, order.buyer.contact, ...(order.buyer.address ? [order.buyer.address] : []));
      if (order.buyer.note) lines.push(`Note: ${order.buyer.note}`);
    } else {
      lines.push("", "It is a digital product: the buyer already has the download.");
    }
  } else if (event === "payout") {
    subject = `You were paid ${ngn(Number(order.payout?.cngnAmount ?? order.totalNgn))} for ${item}`;
    lines.push(`${order.payout?.cngnAmount ?? order.totalNgn} cNGN is in your wallet for order ${order.id}.`);
    if (order.payout) lines.push(`Receipt: ${explorerTx(order.payout.txHash)}`);
  } else {
    const last = order.refunds?.filter((r) => r.txHash).at(-1);
    subject = `Order ${order.id} was refunded`;
    lines.push(
      `The buyer's payment for ${item} was refunded${last ? ` (${Number(last.amount) / 1e6} USD₮, ${last.reason})` : ""}.`,
      ...(last?.txHash ? [`Receipt: ${explorerTx(last.txHash)}`] : []),
    );
  }
  lines.push("", `Dashboard: ${dashboardUrl}`, "", "Kasuwa");
  return { subject, text: lines.join("\n") };
}

export async function sendEmail(to: string, subject: string, text: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!emailEnabled()) return false;
  const res = await fetcher("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, text }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return true;
}

/** Email the seller about an order event. Safe to call without awaiting. */
export async function notifySeller(event: NotifyEvent, order: Order, fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    if (!emailEnabled() || order.test) return false;
    const store = await getStore(order.storeSlug);
    if (!store?.sellerEmail) return false;
    if (!(await kv.setNX(`notified:${order.id}:${event}`, Date.now()))) return false;
    // The dashboard link carries no token: the seller pastes theirs (or uses the bookmarked #token= link).
    const { subject, text } = composeEmail(event, order, store.name, `${config.publicUrl}/dashboard/${store.slug}`);
    return await sendEmail(store.sellerEmail, subject, text, fetcher);
  } catch (e) {
    console.warn(`[notify] ${event} email for ${order.id} failed:`, (e as Error).message);
    return false;
  }
}

/** Fire and forget. */
export function notify(event: NotifyEvent, order: Order): void {
  void notifySeller(event, structuredClone(order));
}
