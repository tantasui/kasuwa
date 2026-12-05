/** Shared checkout logic for the web page, the MCP server and agent buyers. */
import { formatUnits } from "viem";
import { config } from "./config";
import { assertMinimum, formatNgn, priceNgnInUsdt } from "./pricing";
import { allocateDeposit, depositsEnabled, depositUri } from "./deposit";
import { createOrder, getProduct, getStore, newOrderId, productKind, saveProduct, type Order } from "./store";
import { isAddress } from "./config";

export interface CheckoutInput {
  productId: string;
  quantity: number;
  buyer: Order["buyer"];
  channel: Order["channel"];
  agent?: Order["agent"];
  /** Optional: where to refund if something goes wrong (exchange senders can't be refunded directly). */
  refundAddress?: string;
}

export async function startCheckout(input: CheckoutInput) {
  const product = await getProduct(input.productId);
  if (!product || !product.active) throw new Error("Product not found or no longer for sale.");
  const store = await getStore(product.storeSlug);
  if (!store) throw new Error("Store not found.");
  const kind = productKind(product);
  // One copy of a digital item per order: the same link is handed over either way.
  const quantity = kind === "digital" ? 1 : Math.max(1, Math.floor(input.quantity || 1));
  if (product.stock !== null && product.stock < quantity) throw new Error(`Only ${product.stock} left in stock.`);

  const totalNgn = product.priceNgn * quantity;
  const price = await priceNgnInUsdt(totalNgn);
  assertMinimum(price);

  const refundAddress = input.refundAddress?.trim() || undefined;
  if (refundAddress && !isAddress(refundAddress)) throw new Error("Refund address must be a 0x… Celo address.");
  const orderId = newOrderId();
  const deposit = depositsEnabled() ? await allocateDeposit(orderId) : undefined;
  const order = await createOrder({
    storeSlug: store.slug,
    productId: product.id,
    productName: product.name,
    quantity,
    totalNgn,
    usdtAmount: price.usdtAmount.toString(),
    channel: input.channel,
    buyer: input.buyer,
    agent: input.agent,
    kind,
    deposit,
    refundAddress,
  }, orderId);
  return { order, store, product, price, links: orderLinks(order) };
}

export function orderLinks(order: Order) {
  return {
    /** Human checkout + live receipt page. */
    payPage: `${config.publicUrl}/orders/${order.id}`,
    /** x402 endpoint: POST here with an x402 client to pay. */
    x402: `${config.publicUrl}/api/orders/${order.id}/pay`,
  };
}

export function describeOrder(order: Order) {
  return {
    orderId: order.id,
    status: order.status,
    item: `${order.quantity} × ${order.productName}`,
    kind: order.kind ?? "physical",
    delivery:
      order.kind === "digital"
        ? "Digital: the link/code is handed over on the order page (and in the x402 pay response) as soon as payment settles."
        : "Physical: the seller contacts the buyer to deliver.",
    sellerReceives: formatNgn(order.totalNgn) + " (cNGN)",
    buyerPays: `${formatUnits(BigInt(order.usdtAmount), 6)} USD₮ on Celo`,
    priceLockedUntil: order.expiresAt,
    ...orderLinks(order),
    ...(order.deposit
      ? {
          payByAddress: {
            sendExactly: `${formatUnits(BigInt(order.usdtAmount), 6)} USD₮`,
            network: "Celo (chain 42220). Send USD₮ on the Celo network only.",
            depositAddress: order.deposit.address,
            token: "USD₮ 0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e",
            paymentUri: depositUri(order),
            acceptedUntil: "24h after the price lock (late payments are checked against the current rate)",
          },
        }
      : {}),
  };
}

/** Decrement stock once an order is paid. */
export async function consumeStock(order: Order) {
  const p = await getProduct(order.productId);
  if (p && p.stock !== null) {
    p.stock = Math.max(0, p.stock - order.quantity);
    await saveProduct(p);
  }
}
