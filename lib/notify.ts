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
import { renderEmail, renderText, type EmailSpec } from "./email-layout";

export type NotifyEvent = "paid" | "payout" | "refund";

export function emailEnabled(): boolean {
  return !!(process.env.SENDBYTE_API_KEY && process.env.EMAIL_FROM);
}

const ngn = (n: number) => `₦${n.toLocaleString("en-NG")}`;

const usdt = (atomic: string) => `${(Number(atomic) / 1e6).toFixed(2)} USD₮`;

/** A composed email: subject plus matching HTML and plain-text bodies. */
export type ComposedEmail = { subject: string; text: string; html: string };
const build = (subject: string, spec: EmailSpec): ComposedEmail => ({ subject, text: renderText(spec), html: renderEmail(spec) });

export function composeEmail(event: NotifyEvent, order: Order, storeName: string, dashboardUrl: string): ComposedEmail {
  const item = `${order.quantity} × ${order.productName}`;
  const dashboard = { label: "Open my dashboard", url: dashboardUrl, kind: "green" as const };
  if (event === "paid") {
    const physical = (order.kind ?? "physical") === "physical";
    const rows: [string, string][] = [["Item", item], ["Order", order.id]];
    if (physical) {
      rows.push(["Deliver to", [order.buyer.name, order.buyer.contact, order.buyer.address].filter(Boolean).join("\n")]);
      if (order.buyer.note) rows.push(["Note", order.buyer.note]);
    }
    return build(`New order: ${item} (${ngn(order.totalNgn)})`, {
      preheader: `${order.buyer.name} paid for ${item}. Your naira is on its way.`,
      head: { label: "New order", amount: ngn(order.totalNgn), sub: `${item} at ${storeName}` },
      title: `${order.buyer.name.split(" ")[0]} just bought from you`,
      paragraphs: [
        physical
          ? "The payment is in. MyShop AI is converting it to naira and will pay your wallet in a moment. Please arrange delivery with the buyer."
          : "The payment is in. MyShop AI is converting it to naira and will pay your wallet in a moment. It's a digital product, so the buyer already has the download.",
      ],
      steps: [
        { text: "Buyer paid in USD₮", done: true },
        { text: "Converting to naira on Textile FX", done: false },
        { text: physical ? "You deliver the order" : "Your naira lands in your wallet", done: false },
      ],
      rows,
      buttons: [dashboard],
    });
  }
  if (event === "payout") {
    const amount = Number(order.payout?.cngnAmount ?? order.totalNgn);
    return build(`You were paid ${ngn(amount)} for ${item}`, {
      preheader: `${ngn(amount)} in cNGN is in your wallet.`,
      head: { label: "You were paid", amount: ngn(amount), sub: "in cNGN, straight to your wallet" },
      title: "Your naira is in your wallet",
      paragraphs: [`${amount.toLocaleString("en-NG")} cNGN for ${item} is in your wallet. Nothing else to do.`],
      rows: [["Item", item], ["Order", order.id]],
      buttons: [
        ...(order.payout ? [{ label: "View payment receipt", url: explorerTx(order.payout.txHash), kind: "yellow" as const }] : []),
        dashboard,
      ],
    });
  }
  const last = order.refunds?.filter((r) => r.txHash).at(-1);
  return build(`Order ${order.id} was refunded`, {
    preheader: `The buyer's payment for ${item} was refunded.`,
    head: { label: "Refunded", amount: last ? usdt(last.amount) : ngn(order.totalNgn), sub: item },
    title: "This order was refunded",
    paragraphs: [`The buyer's payment for ${item} was sent back to them${last ? ` (${last.reason})` : ""}. You don't need to deliver it.`],
    rows: [["Order", order.id]],
    buttons: [...(last?.txHash ? [{ label: "View refund receipt", url: explorerTx(last.txHash), kind: "yellow" as const }] : []), dashboard],
  });
}

/** The buyer's emails: a receipt once paid (with the download for digital goods), and refunds. */
export function composeBuyerEmail(
  event: "paid" | "refund",
  order: Order,
  storeName: string,
  orderUrl: string,
  delivery?: { url?: string; text?: string },
): ComposedEmail {
  const item = `${order.quantity} × ${order.productName}`;
  const first = order.buyer.name.split(" ")[0];
  const viewOrder = { label: "View my order", url: orderUrl, kind: "yellow" as const };
  if (event === "paid") {
    const digital = (order.kind ?? "physical") === "digital";
    const callout = digital
      ? {
          title: "Your download",
          lines: [
            ...(delivery?.text ? [delivery.text] : []),
            ...(!delivery?.url && !delivery?.text ? ["Open your order page to get it."] : []),
          ],
          button: delivery?.url ? { label: "Download now", url: delivery.url, kind: "green" as const } : undefined,
        }
      : undefined;
    return build(`Receipt: ${item} from ${storeName}`, {
      preheader: digital ? "Payment received. Your download is inside." : `Payment received. ${storeName} will contact you to deliver.`,
      head: { label: "You paid", amount: usdt(order.usdtAmount), sub: `${ngn(order.totalNgn)} to ${storeName}` },
      title: `Thanks, ${first}! Your payment went through.`,
      paragraphs: [
        digital
          ? `Here's your receipt for ${item}.`
          : `Here's your receipt for ${item}. ${storeName} will contact you to arrange delivery.`,
      ],
      callout,
      rows: [["Item", item], ["Store", storeName], ["Order", order.id]],
      buttons: [viewOrder],
      note: "Paid in USD₮ on Celo.",
      noteLink: order.payment?.txHash ? { label: "View your payment on Celoscan", url: explorerTx(order.payment.txHash) } : undefined,
    });
  }
  const last = order.refunds?.filter((r) => r.txHash).at(-1);
  return build(`Refund for ${item} from ${storeName}`, {
    preheader: "Your payment was sent back to you.",
    head: { label: "Refunded", amount: last ? usdt(last.amount) : usdt(order.usdtAmount), sub: `${item} from ${storeName}` },
    title: `Hi ${first}, your payment was refunded`,
    paragraphs: ["The order couldn't be completed, so the money went back to your wallet."],
    rows: [["Item", item], ["Order", order.id]],
    buttons: [...(last?.txHash ? [{ label: "View refund receipt", url: explorerTx(last.txHash), kind: "green" as const }] : []), viewOrder],
  });
}

export async function sendEmail(
  to: string,
  mail: ComposedEmail,
  fetcher: typeof fetch = fetch,
  idempotencyKey?: string,
  tag: "seller" | "buyer" = "seller",
): Promise<boolean> {
  if (!emailEnabled()) return false;
  const client = new SendByte(process.env.SENDBYTE_API_KEY!, { fetch: fetcher, timeoutMs: 10_000, maxAttempts: 2 });
  await client.emails.send({
    from: process.env.EMAIL_FROM!,
    to: [to],
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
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
    const mail = composeEmail(event, order, store.name, `${config.publicUrl}/dashboard/${store.slug}`);
    return await sendEmail(store.sellerEmail, mail, fetcher, `${order.id}:${event}`);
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
    const mail = composeBuyerEmail(
      event,
      order,
      store?.name ?? "MyShop AI",
      `${config.publicUrl}/orders/${order.id}`,
      product?.delivery,
    );
    return await sendEmail(order.buyer.email, mail, fetcher, `${order.id}:${event}:buyer`, "buyer");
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
