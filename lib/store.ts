/** Stores, products and orders. Plain JSON records in the KV store. */
import { createHash, randomBytes } from "node:crypto";
import { kv } from "./db";
import { CHAIN_ID, TOKENS } from "./config";

export interface Store {
  slug: string;
  name: string;
  tagline: string;
  ownerName: string;
  /** Celo address (e.g. the seller's MiniPay wallet) that receives cNGN. */
  payoutAddress: `0x${string}`;
  contact?: string;
  /** Optional: where order, payout and refund emails go (needs SENDBYTE_API_KEY). Private. */
  sellerEmail?: string;
  adminTokenHash: string;
  productIds: string[];
  createdAt: string;
}

export interface Product {
  id: string;
  storeSlug: string;
  name: string;
  description: string;
  /** Whole naira. */
  priceNgn: number;
  imageUrl?: string;
  /** null = unlimited. */
  stock: number | null;
  active: boolean;
  /** "physical" needs delivering; "digital" is handed over automatically once paid. Missing = physical. */
  kind?: ProductKind;
  /** Digital products only. PRIVATE: shown to the seller and to paid orders, never on public pages. */
  delivery?: DigitalDelivery;
  createdAt: string;
}

export type ProductKind = "physical" | "digital";

export interface DigitalDelivery {
  /** Private https link: Google Drive, Dropbox, Notion, a course invite… */
  url?: string;
  /** Text handed over after payment: a licence key, a code, instructions. */
  text?: string;
}

export const productKind = (p: Pick<Product, "kind">): ProductKind => p.kind ?? "physical";

/** Validate and normalise a digital delivery; throws a seller-readable error. */
export function checkDelivery(d: DigitalDelivery | undefined): DigitalDelivery {
  const url = d?.url?.trim() || undefined;
  const text = d?.text?.trim() || undefined;
  if (!url && !text) throw new Error("A digital product needs a private link (deliveryUrl) or text (deliveryText) to hand over after payment.");
  if (url && !/^https:\/\/\S+$/.test(url)) throw new Error("deliveryUrl must be a full https:// link.");
  return { url, text };
}

export type OrderStatus =
  | "awaiting_payment"
  | "paid"
  | "converting"
  | "paying_seller"
  | "completed"
  | "needs_attention"
  | "expired"
  /** Something arrived at the deposit address, but less than the price minus tolerance. */
  | "underpaid"
  /** A refund is owed but there is no safe address to send it to yet. */
  | "refund_pending"
  | "refunded";

export interface OrderDeposit {
  /** Per-order deposit address (HD index `index` of DEPOSIT_MNEMONIC). */
  address: `0x${string}`;
  index: number;
  /** Block when the order was created: Transfer logs are scanned from here. */
  fromBlock?: string;
  /** Total USD₮ (atomic) seen arriving, including what was already swept. */
  received?: string;
  senders?: string[];
  txHashes?: string[];
  sweepTx?: string;
  /** USD₮ (atomic) moved to the agent wallet by the sweep. */
  swept?: string;
  topUpTx?: string;
}

export interface OrderRefund {
  reason: string;
  /** USD₮ atomic. */
  amount: string;
  to?: string;
  txHash?: string;
  at: string;
}

export interface Order {
  id: string;
  storeSlug: string;
  productId: string;
  productName: string;
  quantity: number;
  /** What the seller receives, whole naira. */
  totalNgn: number;
  /** What the buyer pays, USD₮ atomic units (6 decimals), locked at checkout. */
  usdtAmount: string;
  channel: "web" | "mcp" | "agent";
  /** email: where the buyer gets their receipt (and digital download). Private. */
  buyer: { name: string; contact: string; email?: string; address?: string; note?: string };
  /** humanId is the Self nullifier: the same for every agent run by one person. */
  agent?: { address: string; verified: boolean; agentId?: string; humanId?: string };
  /** Copied from the product at checkout. Missing = physical. */
  kind?: ProductKind;
  status: OrderStatus;
  payment?: {
    method?: "x402" | "deposit";
    txHash?: string;
    payer?: string;
    /** USD₮ atomic actually received (deposits can differ from the price). */
    amount?: string;
    paidAt?: string;
  };
  deposit?: OrderDeposit;
  /** Where to refund if needed (exchange deposits cannot be refunded to their sender). */
  refundAddress?: string;
  refunds?: OrderRefund[];
  /** A second payment for an already-paid order (e.g. x402 and a deposit at once): refunded in full. */
  duplicatePayments?: { method: "x402" | "deposit"; txHash?: string; payer?: string; amount: string; refundTx?: string }[];
  /** Failed settlement attempts and when the next retry may run. */
  settleAttempts?: number;
  nextRetryAt?: string;
  /** Test orders are left out of the public /proof page. */
  test?: boolean;
  conversion?: { rfqId?: string; approvalTx?: string; swapTx?: string; usdtIn?: string; cngnOut?: string };
  payout?: { txHash: string; cngnAmount: string };
  error?: string;
  events: { at: string; msg: string }[];
  createdAt: string;
  expiresAt: string;
  updatedAt: string;
}

const now = () => new Date().toISOString();
const id = (prefix: string) => `${prefix}_${randomBytes(6).toString("hex")}`;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

function slugify(s: string) {
  return (
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "store"
  );
}

// ─── Stores ──────────────────────────────────────────────────────────────

export async function createStore(input: {
  name: string;
  tagline?: string;
  ownerName: string;
  payoutAddress: `0x${string}`;
  contact?: string;
  sellerEmail?: string;
}): Promise<{ store: Store; adminToken: string }> {
  let slug = slugify(input.name);
  if (await kv.get(`store:${slug}`)) slug = `${slug}-${randomBytes(2).toString("hex")}`;
  const adminToken = `kas_${randomBytes(18).toString("hex")}`;
  const store: Store = {
    slug,
    name: input.name.trim(),
    tagline: input.tagline?.trim() ?? "",
    ownerName: input.ownerName.trim(),
    payoutAddress: input.payoutAddress,
    contact: input.contact?.trim(),
    sellerEmail: input.sellerEmail?.trim() || undefined,
    adminTokenHash: hash(adminToken),
    productIds: [],
    createdAt: now(),
  };
  await kv.set(`store:${slug}`, store);
  await kv.addToList("stores", slug);
  return { store, adminToken };
}

export async function getStore(slug: string) {
  return kv.get<Store>(`store:${slug}`);
}

export async function listStores(): Promise<Store[]> {
  const slugs = await kv.getList("stores");
  const stores = await Promise.all(slugs.map((s) => getStore(s)));
  return stores.filter((s): s is Store => !!s);
}

/** Returns the store if the admin token matches, otherwise throws a readable error. */
export async function authStore(slug: string, adminToken: string): Promise<Store> {
  const store = await getStore(slug);
  if (!store) throw new Error(`No store with slug "${slug}".`);
  if (hash(adminToken) !== store.adminTokenHash) throw new Error("Wrong admin token for this store.");
  return store;
}

export async function updateStore(store: Store) {
  await kv.set(`store:${store.slug}`, store);
}

// ─── Products ────────────────────────────────────────────────────────────

export async function addProduct(
  store: Store,
  input: {
    name: string;
    description?: string;
    priceNgn: number;
    imageUrl?: string;
    stock?: number | null;
    kind?: ProductKind;
    delivery?: DigitalDelivery;
  },
): Promise<Product> {
  const kind = input.kind ?? "physical";
  const delivery = kind === "digital" ? checkDelivery(input.delivery) : undefined;
  const product: Product = {
    id: id("prd"),
    storeSlug: store.slug,
    name: input.name.trim(),
    description: input.description?.trim() ?? "",
    priceNgn: Math.round(input.priceNgn),
    imageUrl: input.imageUrl,
    stock: input.stock ?? null,
    active: true,
    kind,
    delivery,
    createdAt: now(),
  };
  await kv.set(`product:${product.id}`, product);
  store.productIds.push(product.id);
  await updateStore(store);
  return product;
}

export async function getProduct(productId: string) {
  return kv.get<Product>(`product:${productId}`);
}

export async function saveProduct(p: Product) {
  await kv.set(`product:${p.id}`, p);
}

export async function listProducts(store: Store, includeInactive = false): Promise<Product[]> {
  const ps = await Promise.all(store.productIds.map((pid) => getProduct(pid)));
  return ps.filter((p): p is Product => !!p && (includeInactive || p.active));
}

// ─── Orders ──────────────────────────────────────────────────────────────

export async function createOrder(
  input: Omit<Order, "id" | "status" | "events" | "createdAt" | "updatedAt" | "expiresAt">,
  orderId = id("ord"),
) {
  const order: Order = {
    ...input,
    id: orderId,
    status: "awaiting_payment",
    events: [{ at: now(), msg: "Order created, waiting for payment" }],
    createdAt: now(),
    updatedAt: now(),
    // The USD₮ price is locked for 15 minutes.
    expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
  };
  await kv.set(`order:${order.id}`, order);
  await kv.addToList(`orders:${order.storeSlug}`, order.id);
  await kv.addToList("orders:all", order.id);
  return order;
}

export async function getOrder(orderId: string) {
  return kv.get<Order>(`order:${orderId}`);
}

export async function saveOrder(order: Order, event?: string) {
  order.updatedAt = now();
  if (event) order.events.push({ at: order.updatedAt, msg: event });
  await kv.set(`order:${order.id}`, order);
}

export async function listOrders(storeSlug: string): Promise<Order[]> {
  const ids = await kv.getList(`orders:${storeSlug}`);
  const orders = await Promise.all(ids.map((o) => getOrder(o)));
  return orders
    .filter((o): o is Order => !!o)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Public view of an order: hides the buyer's contact details. */
export const newOrderId = () => id("ord");

export function publicOrder(o: Order) {
  const { buyer, agent, refundAddress, ...rest } = o;
  return { ...rest, kind: o.kind ?? "physical", buyer: { name: buyer.name.split(" ")[0] } };
}

/** The buyer has paid once x402 settled; conversion and payout can still be running. */
export const isPaid = (o: Order) => !!o.payment?.txHash;

/**
 * What the buyer (or anyone holding the order link) sees. Digital goods are included
 * once the order is paid, read from the product so a seller can fix a broken link later.
 */
export async function buyerOrderView(o: Order) {
  const view: ReturnType<typeof publicOrder> & {
    delivery?: DigitalDelivery;
    depositUri?: string;
    hasRefundAddress?: boolean;
    missingUsdt?: string;
  } = publicOrder(o);
  view.hasRefundAddress = !!o.refundAddress;
  if (o.deposit) {
    view.depositUri = `ethereum:${TOKENS.USDT.address}@${CHAIN_ID}/transfer?address=${o.deposit.address}&uint256=${o.usdtAmount}`;
    if (o.status === "underpaid" && o.deposit.received) {
      view.missingUsdt = (BigInt(o.usdtAmount) - BigInt(o.deposit.received)).toString();
    }
  }
  if (o.kind === "digital" && isPaid(o)) {
    const p = await getProduct(o.productId);
    if (p?.delivery) view.delivery = p.delivery;
  }
  return view;
}
