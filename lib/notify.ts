/**
 * Seller and buyer emails through SendByte (SENDBYTE_API_KEY + EMAIL_FROM). A no-op when
 * either is unset or there is no address. Never throws and never blocks settlement:
 * callers fire it and move on. Each (order, event, recipient) is sent at most once.
 */
import { SendByte } from "@sendbyte/node";
import { config } from "./config";
import { explorerTx } from "./chain";
import { kv } from "./db";
import { getProduct, getStore, type Order } from "./store";

export type NotifyEvent = "paid" | "payout" | "refund";

export function emailEnabled(): boolean {
  return !!(process.env.SENDBYTE_API_KEY && process.env.EMAIL_FROM);
}

const ngn = (n: number) => `₦${n.toLocaleString("en-NG")}`;

export function composeEmail(event: NotifyEvent, order: Order, storeName: string, dashboardUrl: string) {
  const item = `${order.quantity} × ${order.productName}`;
  const lines: string[] = [];
  let subject: string;
  if (event === "paid") {
    subject = `New order: ${item} (${ngn(order.totalNgn)})`;
    lines.push(`${order.buyer.name} paid for ${item} at ${storeName}.`, "MyShop AI is converting it to naira and will pay your wallet in a moment.");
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
  lines.push("", `Dashboard: ${dashboardUrl}`, "", "MyShop AI");
  return { subject, text: lines.join("\n") };
}

/** The buyer's emails: a receipt once paid (with the download for digital goods), and refunds. */
export function composeBuyerEmail(
  event: "paid" | "refund",
  order: Order,
  storeName: string,
  orderUrl: string,
  delivery?: { url?: string; text?: string },
) {
  const item = `${order.quantity} × ${order.productName}`;
  const lines: string[] = [`Hi ${order.buyer.name.split(" ")[0]},`, ""];
  let subject: string;
  if (event === "paid") {
    subject = `Receipt: ${item} from ${storeName}`;
    lines.push(
      `Your payment of ${Number(order.usdtAmount) / 1e6} USD₮ for ${item} (${ngn(order.totalNgn)}) at ${storeName} went through.`,
    );
    if ((order.kind ?? "physical") === "digital") {
      lines.push("", "Your download:");
      if (delivery?.url) lines.push(delivery.url);
      if (delivery?.text) lines.push(delivery.text);
      if (!delivery?.url && !delivery?.text) lines.push(`Open your order page to get it: ${orderUrl}`);
    } else {
      lines.push("", "The seller will contact you to arrange delivery.");
    }
    if (order.payment?.txHash) lines.push("", `Payment receipt: ${explorerTx(order.payment.txHash)}`);
  } else {
    const last = order.refunds?.filter((r) => r.txHash).at(-1);
    subject = `Refund for ${item} from ${storeName}`;
    lines.push(
      `Your payment for ${item} was refunded${last ? `: ${Number(last.amount) / 1e6} USD₮` : ""}.`,
      ...(last?.txHash ? [`Refund receipt: ${explorerTx(last.txHash)}`] : []),
    );
  }
  lines.push("", `Your order: ${orderUrl}`, "", "MyShop AI");
  return { subject, text: lines.join("\n") };
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const linkify = (s: string) => s.replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}">${u}</a>`);

/** The plain-text body as simple HTML, so links are clickable in every client. */
export function toHtml(text: string): string {
  const body = linkify(escapeHtml(text)).replace(/\n/g, "<br>");
  return `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a">${body}</div>`;
}

export async function sendEmail(
  to: string,
  subject: string,
  text: string,
  fetcher: typeof fetch = fetch,
  idempotencyKey?: string,
  tag: "seller" | "buyer" = "seller",
): Promise<boolean> {
  if (!emailEnabled()) return false;
  const client = new SendByte(process.env.SENDBYTE_API_KEY!, { fetch: fetcher, timeoutMs: 10_000, maxAttempts: 2 });
  await client.emails.send({
    from: process.env.EMAIL_FROM!,
    to: [to],
    subject,
    text,
    html: toHtml(text),
    tags: [tag],
    ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
  });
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
    return await sendEmail(store.sellerEmail, subject, text, fetcher, `${order.id}:${event}`);
  } catch (e) {
    console.warn(`[notify] ${event} email for ${order.id} failed:`, (e as Error).message);
    return false;
  }
}

/** Email the buyer their receipt (on "paid") or refund notice. Safe to call without awaiting. */
export async function notifyBuyer(event: NotifyEvent, order: Order, fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    if (event === "payout" || !emailEnabled() || order.test || !order.buyer.email) return false;
    if (!(await kv.setNX(`notified:${order.id}:${event}:buyer`, Date.now()))) return false;
    const store = await getStore(order.storeSlug);
    const product = order.kind === "digital" && event === "paid" ? await getProduct(order.productId) : null;
    const { subject, text } = composeBuyerEmail(
      event,
      order,
      store?.name ?? "MyShop AI",
      `${config.publicUrl}/orders/${order.id}`,
      product?.delivery,
    );
    return await sendEmail(order.buyer.email, subject, text, fetcher, `${order.id}:${event}:buyer`, "buyer");
  } catch (e) {
    console.warn(`[notify] buyer ${event} email for ${order.id} failed:`, (e as Error).message);
    return false;
  }
}

/** Fire and forget: the seller and (when there's an address) the buyer. */
export function notify(event: NotifyEvent, order: Order): void {
  void notifySeller(event, structuredClone(order));
  void notifyBuyer(event, structuredClone(order));
}
