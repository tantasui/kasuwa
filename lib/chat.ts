/**
 * The on-site seller assistant: the seller tools from lib/tools.ts as AI SDK tools,
 * the system prompt, and the model choice.
 *
 * The admin token never reaches the model: create_store's token is stripped from
 * the result and kept server-side under the chat's httpOnly session cookie, and
 * the store-scoped tools take no storeSlug/adminToken input; both are injected
 * here from that session.
 */
import { anthropic } from "@ai-sdk/anthropic";
import { google } from "@ai-sdk/google";
import { stepCountIs, tool, type LanguageModel, type ToolSet } from "ai";
import { z } from "zod";
import { config } from "./config";
import { formatNgn } from "./pricing";
import { getProduct, getStore } from "./store";
import { tools, type ToolName } from "./tools";
import { canCreateStore, getSellerSession, limitMessage, noteStoreCreated, setSellerSession } from "./chat-guard";
import { uploadsEnabled } from "./r2";

/** The tools the chat offers. No buyer tools, no mark_test_order, no retry_order. */
export const CHAT_TOOLS = [
  "create_store",
  "add_product",
  "update_product",
  "update_store",
  "view_store",
  "list_orders",
  "cashout_link",
  "cashout_status",
] as const;
export type ChatToolName = (typeof CHAT_TOOLS)[number];

/** Fields the server fills in from the session instead of the model. */
export const INJECTED_FIELDS = ["storeSlug", "adminToken"] as const;
const STORE_SCOPED = new Set<ChatToolName>(["add_product", "update_product", "update_store", "list_orders", "cashout_link"]);

export const MAX_STEPS = 12;

/** The chat tool's input schema: the MCP schema minus the injected fields. */
export function chatInputShape(name: ChatToolName): z.ZodRawShape {
  const shape: Record<string, z.ZodTypeAny> = { ...(tools[name].inputSchema as z.ZodRawShape) };
  if (STORE_SCOPED.has(name)) for (const f of INJECTED_FIELDS) delete shape[f];
  return shape;
}

export type StoreCard = { type: "store"; storeName: string; storeUrl: string };
export type ProductCard = { type: "product"; name: string; price: string; imageUrl?: string; url: string; digital: boolean };
export type ChatToolOutput =
  | { ok: true; summary: string; data?: unknown; card?: StoreCard | ProductCard }
  | { ok: false; error: string };

/** Replace every occurrence of a secret in a JSON-able value. */
export function scrub<T>(value: T, secret: string | undefined): T {
  if (!secret) return value;
  return JSON.parse(JSON.stringify(value).split(secret).join("[hidden]")) as T;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function sellerTools(ctx: { sid: string; ip: string }): ToolSet {
  const run = async (name: ChatToolName, input: Record<string, unknown>): Promise<ChatToolOutput> => {
    const session = await getSellerSession(ctx.sid);
    try {
      if (name === "create_store") return await createStore(input);
      let args = input;
      if (STORE_SCOPED.has(name)) {
        if (!session) return { ok: false, error: "There is no store in this chat yet. Create one with create_store first." };
        args = { ...input, storeSlug: session.slug, adminToken: session.token };
      }
      const r = await tools[name].handler(args as never);
      let card: ProductCard | undefined;
      if (name === "add_product") {
        const p = await getProduct((r.data as { productId: string }).productId);
        if (p) {
          card = {
            type: "product",
            name: p.name,
            price: formatNgn(p.priceNgn),
            imageUrl: p.imageUrl,
            url: `${config.publicUrl}/s/${p.storeSlug}/${p.id}`,
            digital: p.kind === "digital",
          };
        }
      }
      return scrub({ ok: true as const, summary: r.summary, data: r.data, card }, session?.token);
    } catch (e) {
      return scrub({ ok: false as const, error: errorText(e) }, session?.token);
    }
  };

  const createStore = async (input: Record<string, unknown>): Promise<ChatToolOutput> => {
    if (!(await canCreateStore(ctx.ip))) return { ok: false, error: limitMessage("stores").error };
    const r = await tools.create_store.handler(input as never);
    const { adminToken, storeSlug, storeUrl } = r.data as { adminToken: string; storeSlug: string; storeUrl: string };
    await setSellerSession(ctx.sid, { slug: storeSlug, token: adminToken });
    await noteStoreCreated(ctx.ip);
    const store = await getStore(storeSlug);
    // Keep only lines without the token or the token-bearing dashboard link.
    const summary = r.summary
      .split("\n")
      .filter((l) => !l.includes(adminToken) && !/dashboard/i.test(l))
      .join("\n");
    const result: ChatToolOutput = {
      ok: true,
      summary: `${summary}\nThe seller's private dashboard is behind the "My dashboard" button in this chat.`,
      data: { storeSlug, storeUrl },
      card: { type: "store", storeName: store?.name ?? String(input.storeName), storeUrl },
    };
    if (JSON.stringify(result).includes(adminToken)) throw new Error("internal: token in tool result");
    return result;
  };

  return Object.fromEntries(
    CHAT_TOOLS.map((name) => [
      name,
      tool({
        description: tools[name].description,
        inputSchema: z.object(chatInputShape(name)),
        execute: async (input: Record<string, unknown>) => run(name, input),
      }),
    ]),
  );
}

/** "anthropic" (default) or "google"; tolerant of case and stray spaces in the env value. */
export const llmProvider = () => ((process.env.LLM_PROVIDER || "").trim().toLowerCase() === "google" ? "google" : "anthropic");

export function chatModel(): LanguageModel {
  const model = process.env.LLM_MODEL?.trim();
  if (llmProvider() === "google") return google(model || "gemini-3.5-flash");
  return anthropic(model || "claude-haiku-5-5");
}

export const chatEnabled = () =>
  llmProvider() === "google"
    ? !!process.env.GOOGLE_GENERATIVE_AI_API_KEY
    : !!process.env.ANTHROPIC_API_KEY;

export async function systemPrompt(sid: string): Promise<string> {
  const session = await getSellerSession(sid);
  const store = session ? await getStore(session.slug) : null;
  return `You are the MyShop AI seller assistant on ${config.publicUrl}. You help small Nigerian sellers open an online store in this chat. Buyers anywhere pay in USD₮ on Celo; MyShop AI converts it on Textile FX and pays the seller's own wallet the naira price in cNGN, seconds after each sale.

How you talk:
- Warm, plain and short: one to three sentences. Nigerian context: naira, WhatsApp, Instagram, MiniPay, Lagos/Abuja/Kano are familiar. Light Pidgin is fine if the seller uses it first.
- Ask ONE question at a time, then wait.
- Plain text only: no markdown, no headings, no bullet lists, no bold.
- Prices are whole naira (₦25,000 → 25000). Never quote dollar prices unless asked.
- Never invent facts about the seller, their products, prices or results.

The order to collect things in (skip what they've already told you):
1. What they sell.
2. A store name (suggest one or two from what they sell) and the name buyers should see as the seller.
3. Their payout address: a Celo wallet address that starts with 0x and is 42 characters long. If they don't have one, explain briefly: MiniPay is a free wallet inside Opera Mini (or the MiniPay app); open it, tap their balance or the receive button, and copy the 0x address. Any Celo wallet works (Valora, MetaMask on Celo). Never accept a bank account or an exchange deposit address.
4. Their email address (required: it's where we tell them about every sale and payout, and it stays private). Optionally, a WhatsApp number buyers can reach.
Don't call create_store until you have the email. Then call create_store. After it succeeds, tell them their store is live and that the buttons under the message open the store, share it on WhatsApp and open their private dashboard.
5. Products, one at a time: name, price in naira, a short description, and a photo if they have one. Ask if it's physical (they deliver it) or digital (an e-book, course, template, licence…). For a digital product, ask for the private link or code the buyer should get after paying (deliveryUrl or deliveryText); explain it stays hidden until someone pays. Then call add_product. Offer to add the next one.

Photos: ${
    uploadsEnabled()
      ? "the seller can attach a photo with the camera button. When a message has a photo, look at it, suggest a product name and a one-line description, and use the photo's URL (given in the message as 'Photo uploaded: <url>') as imageUrl."
      : "uploads are off; the seller can paste a public https link to a photo, which you use as imageUrl."
  }

Rules:
- You manage the store opened in this chat. You never see or need an admin token; the server handles it. If a tool says there is no store yet, create one first.
- If the seller wants to open another, separate store, that's fine: collect its details and call create_store. From then on this chat manages the new store; their earlier store stays live and they keep its dashboard link.
- Cashing out: if the seller wants their naira in a bank account, call cashout_link and give them the link. They open it in the wallet the store pays into (e.g. MiniPay), choose the bank, check the account name and confirm; ₦1,000 to ₦50,000 at a time. To check one, call cashout_status with its co_ id.
- If a tool returns an error, explain it simply and ask for what's needed (e.g. a payout address must be 42 characters starting with 0x).
- For anything else (buying, refunds, the Celo/Textile details), answer briefly and point to ${config.publicUrl}/proof or the MCP connector at ${config.publicUrl}/mcp.
${store ? `\nThis chat already has a store: "${store.name}" (storeSlug "${store.slug}", ${config.publicUrl}/s/${store.slug}).` : ""}`;
}

export const stopWhen = stepCountIs(MAX_STEPS);

export type { ToolName };
