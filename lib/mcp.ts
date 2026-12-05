/**
 * MyShop AI MCP server. Connect it to Claude (claude.ai → Settings → Connectors →
 * Add custom connector → https://YOUR-APP/mcp) and talk to it:
 *   Sellers: "Make me a store for my ankara bags…"  → create_store, add_product…
 *   Buyers:  "Find me a gift under ₦30k and buy it" → find_products, buy_product
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { formatUnits } from "viem";
import { config, isAddress, TOKENS } from "./config";
import { agentAccount, erc20Balance, explorerTx } from "./chain";
import { describeOrder, startCheckout } from "./checkout";
import { formatNgn, priceNgnInUsdt } from "./pricing";
import { dashboardLink } from "./dashboard";
import { setRefundAddress } from "./refund";
import { settleOrder } from "./settlement";
import {
  addProduct,
  authStore,
  buyerOrderView,
  checkDelivery,
  productKind,
  createStore,
  getOrder,
  getProduct,
  getStore,
  listOrders,
  listProducts,
  listStores,
  publicOrder,
  saveOrder,
  saveProduct,
  updateStore,
} from "./store";
import { emailEnabled } from "./notify";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

const ok = (summary: string, data?: unknown): ToolResult => ({
  content: [{ type: "text", text: data === undefined ? summary : `${summary}\n\n${JSON.stringify(data, null, 2)}` }],
});
const fail = (e: unknown): ToolResult => ({
  content: [{ type: "text", text: `Error: ${e instanceof Error ? e.message : String(e)}` }],
  isError: true,
});
const storeUrl = (slug: string) => `${config.publicUrl}/s/${slug}`;

async function wrap(fn: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await fn();
  } catch (e) {
    return fail(e);
  }
}

export function buildMcpServer() {
  const server = new McpServer(
    { name: "myshopai", version: "0.1.0" },
    {
      instructions:
        "MyShop AI lets anyone open an online store in a chat, price it in naira, and get paid by buyers anywhere. " +
        "Buyers pay in USD₮ on Celo (x402, no gas needed); the MyShop AI agent converts to cNGN on Textile FX and " +
        "pays the seller's wallet in naira. SELLER FLOW: create_store (needs a Celo payout address, e.g. the seller's " +
        "MiniPay wallet) → add_product for each item → share the store link. Products are physical (the seller " +
        "delivers) or digital (kind=digital plus a private deliveryUrl and/or deliveryText that MyShop AI hands to the " +
        "buyer automatically once they pay, e.g. an e-book Drive link, a course invite or a licence key). " +
        "create_store returns an admin token; " +
        "keep it in the conversation and pass it to every seller tool. BUYER FLOW: find_products / view_store → " +
        "buy_product → give the buyer the pay link → order_status. Prices are in whole naira.",
    },
  );

  // ─── Seller tools ──────────────────────────────────────────────────────

  server.registerTool(
    "create_store",
    {
      title: "Create a store",
      description:
        "Open a new MyShop AI storefront. Returns the public store link and an admin token the seller needs for all " +
        "other seller tools. The payout address is the Celo wallet that receives naira (cNGN) for every sale.",
      inputSchema: {
        storeName: z.string().min(2).max(60).describe("Store name, e.g. 'Ada's Ankara Bags'"),
        ownerName: z.string().min(1).max(60).describe("Seller's name"),
        payoutAddress: z.string().describe("Seller's Celo wallet address (0x…), e.g. their MiniPay address"),
        tagline: z.string().max(140).optional().describe("One line about the store"),
        contact: z.string().max(120).optional().describe("WhatsApp/phone/Instagram buyers can reach"),
        sellerEmail: z
          .string()
          .email()
          .optional()
          .describe("Optional, private: email for new-order, payout and refund notices"),
      },
    },
    async (a) =>
      wrap(async () => {
        if (!isAddress(a.payoutAddress)) throw new Error("payoutAddress must be a 0x… Celo address (42 characters).");
        const { store, adminToken } = await createStore({
          name: a.storeName,
          ownerName: a.ownerName,
          payoutAddress: a.payoutAddress as `0x${string}`,
          tagline: a.tagline,
          contact: a.contact,
          sellerEmail: a.sellerEmail,
        });
        const dashboard = dashboardLink(config.publicUrl, store.slug, adminToken);
        return ok(
          `Store "${store.name}" is live at ${storeUrl(store.slug)}\n` +
            `Admin token (keep it secret, needed to add products and see orders): ${adminToken}\n` +
            `Seller dashboard (private, bookmark it; the token after # never leaves the browser): ${dashboard}\n` +
            `Every sale pays ${store.payoutAddress} in cNGN.`,
          { storeSlug: store.slug, storeUrl: storeUrl(store.slug), dashboardUrl: dashboard, adminToken },
        );
      }),
  );

  server.registerTool(
    "add_product",
    {
      title: "Add a product",
      description:
        "Add an item to a store. Price is in whole naira. Image must be a public https URL if given. " +
        "For a digital product (e-book, template, course, preset, licence…) set kind=digital and give a private " +
        "deliveryUrl and/or deliveryText: buyers only see it after paying, and it is handed over instantly.",
      inputSchema: {
        storeSlug: z.string(),
        adminToken: z.string(),
        name: z.string().min(1).max(80),
        priceNgn: z.number().int().positive().describe("Price in naira, e.g. 25000"),
        description: z.string().max(600).optional(),
        imageUrl: z.string().url().optional(),
        stock: z.number().int().min(0).optional().describe("Units available; omit for unlimited"),
        kind: z.enum(["physical", "digital"]).default("physical").describe("physical = seller delivers; digital = handed over automatically"),
        deliveryUrl: z.string().max(1000).optional().describe("Digital only, PRIVATE: https link the buyer gets after paying"),
        deliveryText: z.string().max(2000).optional().describe("Digital only, PRIVATE: code, licence key or instructions shown after paying"),
      },
    },
    async (a) =>
      wrap(async () => {
        const store = await authStore(a.storeSlug, a.adminToken);
        const p = await addProduct(store, {
          ...a,
          delivery: a.kind === "digital" ? { url: a.deliveryUrl, text: a.deliveryText } : undefined,
        });
        const price = await priceNgnInUsdt(p.priceNgn).catch(() => null);
        return ok(
          `Added ${p.kind === "digital" ? "digital product " : ""}"${p.name}" at ${formatNgn(p.priceNgn)}` +
            `${price ? ` (buyers pay about ${price.usdtDisplay} USD₮)` : ""}.\n` +
            (p.kind === "digital" ? "Buyers get the private link/text automatically right after they pay.\n" : "") +
            `Product page: ${storeUrl(store.slug)}/${p.id}`,
          { productId: p.id, kind: p.kind },
        );
      }),
  );

  server.registerTool(
    "update_product",
    {
      title: "Update a product",
      description:
        "Change a product's name, price, description, image, stock, kind or private digital delivery " +
        "(deliveryUrl/deliveryText), or hide it (active=false). Fixing a digital link also fixes it for past buyers.",
      inputSchema: {
        storeSlug: z.string(),
        adminToken: z.string(),
        productId: z.string(),
        name: z.string().max(80).optional(),
        priceNgn: z.number().int().positive().optional(),
        description: z.string().max(600).optional(),
        imageUrl: z.string().url().optional(),
        stock: z.number().int().min(0).nullable().optional(),
        active: z.boolean().optional(),
        kind: z.enum(["physical", "digital"]).optional(),
        deliveryUrl: z.string().max(1000).optional(),
        deliveryText: z.string().max(2000).optional(),
      },
    },
    async (a) =>
      wrap(async () => {
        const store = await authStore(a.storeSlug, a.adminToken);
        const p = await getProduct(a.productId);
        if (!p || p.storeSlug !== store.slug) throw new Error("No such product in this store.");
        if (a.name !== undefined) p.name = a.name;
        if (a.priceNgn !== undefined) p.priceNgn = a.priceNgn;
        if (a.description !== undefined) p.description = a.description;
        if (a.imageUrl !== undefined) p.imageUrl = a.imageUrl;
        if (a.stock !== undefined) p.stock = a.stock;
        if (a.active !== undefined) p.active = a.active;
        if (a.kind !== undefined) p.kind = a.kind;
        if (productKind(p) === "digital") {
          p.delivery = checkDelivery({
            url: a.deliveryUrl !== undefined ? a.deliveryUrl : p.delivery?.url,
            text: a.deliveryText !== undefined ? a.deliveryText : p.delivery?.text,
          });
        } else {
          p.delivery = undefined;
        }
        await saveProduct(p);
        return ok(`Updated "${p.name}".`, p);
      }),
  );

  server.registerTool(
    "update_store",
    {
      title: "Update a store",
      description:
        "Change a store's name, tagline, public contact, or the private seller email that gets new-order, payout and " +
        "refund notices. Pass sellerEmail as an empty string to stop emails. The payout address can't be changed here.",
      inputSchema: {
        storeSlug: z.string(),
        adminToken: z.string(),
        storeName: z.string().min(2).max(60).optional(),
        tagline: z.string().max(140).optional(),
        contact: z.string().max(120).optional(),
        sellerEmail: z.union([z.string().email(), z.literal("")]).optional(),
      },
    },
    async (a) =>
      wrap(async () => {
        const store = await authStore(a.storeSlug, a.adminToken);
        if (a.storeName !== undefined) store.name = a.storeName.trim();
        if (a.tagline !== undefined) store.tagline = a.tagline.trim();
        if (a.contact !== undefined) store.contact = a.contact.trim() || undefined;
        if (a.sellerEmail !== undefined) store.sellerEmail = a.sellerEmail.trim() || undefined;
        await updateStore(store);
        return ok(`Updated "${store.name}".`, {
          storeUrl: storeUrl(store.slug),
          tagline: store.tagline,
          contact: store.contact,
          sellerEmail: store.sellerEmail ?? "none (no emails)",
          emailsActive: !!store.sellerEmail && emailEnabled(),
        });
      }),
  );

  server.registerTool(
    "list_orders",
    {
      title: "List store orders",
      description: "See a store's orders, who to deliver to, and the onchain receipts for each payment and payout.",
      inputSchema: { storeSlug: z.string(), adminToken: z.string() },
    },
    async (a) =>
      wrap(async () => {
        const store = await authStore(a.storeSlug, a.adminToken);
        const orders = await listOrders(store.slug);
        const rows = orders.map((o) => ({
          orderId: o.id,
          status: o.status,
          item: `${o.quantity} × ${o.productName}`,
          naira: formatNgn(o.totalNgn),
          kind: o.kind ?? "physical",
          deliverTo: o.kind === "digital" ? { ...o.buyer, delivery: "digital: handed over automatically on payment" } : o.buyer,
          channel: o.channel,
          agent: o.agent,
          payment: o.payment?.txHash ? explorerTx(o.payment.txHash) : undefined,
          conversion: o.conversion?.swapTx ? explorerTx(o.conversion.swapTx) : undefined,
          payout: o.payout ? explorerTx(o.payout.txHash) : undefined,
          refunds: o.refunds?.map((r) => ({
            reason: r.reason,
            usdt: formatUnits(BigInt(r.amount), 6),
            tx: r.txHash ? explorerTx(r.txHash) : "waiting for the buyer's refund address",
          })),
          error: o.error,
          createdAt: o.createdAt,
        }));
        const paid = orders.filter((o) => o.status === "completed");
        return ok(
          `${orders.length} orders, ${paid.length} completed, ${formatNgn(paid.reduce((s, o) => s + o.totalNgn, 0))} paid out.`,
          rows,
        );
      }),
  );

  server.registerTool(
    "retry_order",
    {
      title: "Retry a stuck order",
      description: "If an order shows needs_attention (e.g. Textile had no quote for a moment), run the conversion and payout again.",
      inputSchema: { storeSlug: z.string(), adminToken: z.string(), orderId: z.string() },
    },
    async (a) =>
      wrap(async () => {
        const store = await authStore(a.storeSlug, a.adminToken);
        const order = await getOrder(a.orderId);
        if (!order || order.storeSlug !== store.slug) throw new Error("No such order in this store.");
        if (["awaiting_payment", "underpaid", "expired"].includes(order.status)) throw new Error("This order has not been paid yet.");
        if (["refunded", "refund_pending"].includes(order.status)) throw new Error("This order was refunded; nothing to retry.");
        const after = await settleOrder(order.id);
        return ok(`Order is now ${after.status}.${after.error ? ` ${after.error}` : ""}`, publicOrder(after));
      }),
  );

  server.registerTool(
    "mark_test_order",
    {
      title: "Mark an order as a test",
      description:
        "Flag one of this store's orders as a test (or unflag it). Test orders stay in list_orders but are left out of " +
        "the public /proof page and its totals.",
      inputSchema: { storeSlug: z.string(), adminToken: z.string(), orderId: z.string(), test: z.boolean().default(true) },
    },
    async (a) =>
      wrap(async () => {
        const store = await authStore(a.storeSlug, a.adminToken);
        const order = await getOrder(a.orderId);
        if (!order || order.storeSlug !== store.slug) throw new Error("No such order in this store.");
        order.test = a.test;
        await saveOrder(order, a.test ? "Marked as a test order (hidden from /proof)" : "Test flag removed");
        return ok(`Order ${order.id} ${a.test ? "is now a test order and hidden from /proof" : "counts on /proof again"}.`);
      }),
  );

  // ─── Buyer tools ───────────────────────────────────────────────────────

  server.registerTool(
    "find_products",
    {
      title: "Find products",
      description: "Search every MyShop AI store. Leave query empty to browse everything. Prices are in naira.",
      inputSchema: {
        query: z.string().optional(),
        maxPriceNgn: z.number().int().positive().optional(),
      },
    },
    async (a) =>
      wrap(async () => {
        const q = a.query?.toLowerCase().trim();
        const results = [];
        for (const store of await listStores()) {
          for (const p of await listProducts(store)) {
            const hay = `${p.name} ${p.description} ${store.name} ${store.tagline}`.toLowerCase();
            if (q && !q.split(/\s+/).some((w) => hay.includes(w))) continue;
            if (a.maxPriceNgn && p.priceNgn > a.maxPriceNgn) continue;
            results.push({
              productId: p.id,
              name: p.name,
              price: formatNgn(p.priceNgn),
              kind: productKind(p),
              store: store.name,
              storeSlug: store.slug,
              inStock: p.stock === null ? true : p.stock > 0,
              url: `${storeUrl(store.slug)}/${p.id}`,
            });
          }
        }
        return ok(`${results.length} products found.`, results.slice(0, 30));
      }),
  );

  server.registerTool(
    "view_store",
    {
      title: "View a store",
      description: "Show a store's details and products with naira prices and the current USD₮ price.",
      inputSchema: { storeSlug: z.string() },
    },
    async (a) =>
      wrap(async () => {
        const store = await getStore(a.storeSlug);
        if (!store) throw new Error("Store not found.");
        const products = await listProducts(store);
        const priced = await Promise.all(
          products.map(async (p) => {
            const usdt = await priceNgnInUsdt(p.priceNgn).catch(() => null);
            return {
              productId: p.id,
              name: p.name,
              description: p.description,
              price: formatNgn(p.priceNgn),
              approxUsdt: usdt?.usdtDisplay,
              kind: productKind(p),
              stock: p.stock,
            };
          }),
        );
        return ok(`${store.name} — ${storeUrl(store.slug)}`, { name: store.name, tagline: store.tagline, contact: store.contact, products: priced });
      }),
  );

  server.registerTool(
    "buy_product",
    {
      title: "Buy a product",
      description:
        "Start a purchase. Locks the USD₮ price for 15 minutes and returns a pay link. Give the pay link to the " +
        "buyer: they open it and pay with any Celo wallet (MiniPay, MetaMask…). An x402 agent can pay the x402 URL directly. " +
        "Digital products need no delivery address: the link/code appears on the pay page (and in order_status) once paid.",
      inputSchema: {
        productId: z.string(),
        quantity: z.number().int().min(1).max(100).default(1),
        buyerName: z.string().min(1).max(80).describe("Who the order is for"),
        buyerContact: z.string().min(3).max(120).describe("Phone/WhatsApp/email for delivery"),
        deliveryAddress: z.string().max(300).optional().describe("Physical products only"),
        refundAddress: z
          .string()
          .optional()
          .describe("Optional Celo wallet for refunds. Recommended if the buyer pays from an exchange, which can't receive refunds at its sending address"),
        note: z.string().max(300).optional(),
      },
    },
    async (a) =>
      wrap(async () => {
        const { order, store } = await startCheckout({
          productId: a.productId,
          quantity: a.quantity,
          buyer: { name: a.buyerName, contact: a.buyerContact, address: a.deliveryAddress, note: a.note },
          channel: "mcp",
          refundAddress: a.refundAddress,
        });
        const d = describeOrder(order);
        return ok(
          `Order ${order.id} from ${store.name}: ${d.item}. Pay ${d.buyerPays} here: ${d.payPage}\n` +
            (order.deposit
              ? `Or pay from any wallet or exchange: send exactly ${d.buyerPays.replace(" on Celo", "")} on the Celo network to ${order.deposit.address} (this order's own address).\n`
              : "") +
            `${store.ownerName} will receive ${d.sellerReceives}.`,
          d,
        );
      }),
  );

  server.registerTool(
    "order_status",
    {
      title: "Order status",
      description: "Check an order: paid? converted to naira? seller paid? Includes Celoscan links.",
      inputSchema: { orderId: z.string() },
    },
    async (a) =>
      wrap(async () => {
        const o = await getOrder(a.orderId);
        if (!o) throw new Error("Order not found.");
        const view = await buyerOrderView(o);
        const note: Partial<Record<string, string>> = {
          underpaid: ` Part of the payment arrived; ${view.missingUsdt ? formatUnits(BigInt(view.missingUsdt), 6) : "a little more"} USD₮ is still owed to the same deposit address.`,
          refund_pending: " A refund is owed but there is no safe address to send it to: ask the buyer for a Celo wallet address and call set_refund_address.",
          refunded: " The buyer's USD₮ was sent back; see refunds.",
        };
        return ok(`Order ${o.id} is ${o.status}.${note[o.status] ?? ""}${view.delivery ? " Digital item ready: see delivery." : ""}`, {
          ...describeOrder(o),
          ...(view.delivery ? { delivery: view.delivery } : {}),
          paidWith: o.payment?.method,
          ...(view.missingUsdt ? { stillOwedUsdt: formatUnits(BigInt(view.missingUsdt), 6) } : {}),
          ...(o.refunds?.length ? { refunds: o.refunds.map((r) => ({ ...r, amount: formatUnits(BigInt(r.amount), 6) })) } : {}),
          payment: o.payment?.txHash ? explorerTx(o.payment.txHash) : null,
          conversion: o.conversion?.swapTx ? explorerTx(o.conversion.swapTx) : null,
          payout: o.payout ? explorerTx(o.payout.txHash) : null,
          timeline: o.events,
        });
      }),
  );

  server.registerTool(
    "set_refund_address",
    {
      title: "Set a refund address",
      description:
        "Tell MyShop AI where to send a buyer's refund (a Celo wallet address that can receive USD₮, e.g. MiniPay or Valora; " +
        "not an exchange deposit address). Use it when order_status says refund_pending; the refund is sent straight away.",
      inputSchema: { orderId: z.string(), address: z.string().describe("0x… Celo address") },
    },
    async (a) =>
      wrap(async () => {
        const { order, retry } = await setRefundAddress(a.orderId, a.address);
        const after = retry ? await retry() : order;
        const sent = after.refunds?.filter((r) => r.txHash) ?? [];
        return ok(
          retry
            ? `Refund address saved. Order is now ${after.status}.`
            : "Refund address saved. If this order ever needs a refund, it goes there.",
          { orderId: after.id, status: after.status, refunds: sent.map((r) => ({ ...r, amount: formatUnits(BigInt(r.amount), 6), tx: explorerTx(r.txHash!) })) },
        );
      }),
  );

  server.registerTool(
    "agent_info",
    {
      title: "About the MyShop AI agent",
      description: "The store agent's wallet, ERC-8004 identity and balances.",
      inputSchema: {},
    },
    async () =>
      wrap(async () => {
        const addr = agentAccount().address;
        const [usdt, cngn] = await Promise.all([
          erc20Balance(TOKENS.USDT.address, addr),
          erc20Balance(TOKENS.CNGN.address, addr),
        ]);
        return ok("MyShop AI store agent", {
          wallet: addr,
          erc8004AgentId: config.erc8004AgentId || "not registered yet",
          balances: { USDT: formatUnits(usdt, 6), cNGN: formatUnits(cngn, 6) },
          attributionCode: config.attributionCode,
        });
      }),
  );

  return server;
}
