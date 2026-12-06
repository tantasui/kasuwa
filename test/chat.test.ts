import { afterEach, describe, expect, it, vi } from "vitest";
import "./fake-chain";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { asSchema, generateText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { buildMcpServer } from "../lib/mcp";
import { CHAT_TOOLS, INJECTED_FIELDS, MAX_STEPS, sellerTools, stopWhen, systemPrompt } from "../lib/chat";
import {
  MESSAGES_PER_IP_PER_DAY,
  STORES_PER_IP_PER_DAY,
  canCreateStore,
  clearSellerSession,
  getSellerSession,
  limitMessage,
  overBudget,
  recordUsage,
  takeMessage,
} from "../lib/chat-guard";
import { getStore } from "../lib/store";

vi.mock("../lib/pricing", async (orig) => ({
  ...(await orig<typeof import("../lib/pricing")>()),
  priceNgnInUsdt: async () => ({ usdtDisplay: "2.1" }),
}));

const PAYOUT = "0x13210950ef4e705390ae5d39f66f1E5a9c009AF4";
let n = 0;
const fresh = () => ({ sid: `sid-${++n}-${Date.now()}`, ip: `10.0.${n}.${Date.now() % 250}` });

async function mcpTools() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildMcpServer().connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  return (await client.listTools()).tools;
}

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};
const finish = (unified: "tool-calls" | "stop") => ({ unified, raw: undefined });
/** Run one chat tool directly, as the AI SDK would. */
const exec = (t: ReturnType<typeof sellerTools>, name: string, input: unknown) =>
  (t[name].execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "t", messages: [], context: {} });
const call = (toolName: string, input: unknown, id: string) => ({
  content: [{ type: "tool-call" as const, toolCallId: id, toolName, input: JSON.stringify(input) }],
  finishReason: finish("tool-calls"),
  usage,
  warnings: [],
});

describe("MCP server tool list", () => {
  // Regenerate test/fixtures/mcp-tools.json only for a deliberate tool change.
  it("matches the saved list exactly (tools, descriptions, schemas)", async () => {
    const saved = readFileSync(new URL("./fixtures/mcp-tools.json", import.meta.url), "utf8");
    expect(JSON.stringify(await mcpTools(), null, 2) + "\n").toBe(saved);
  });
});

describe("seller chat tools", () => {
  it("require the seller's email before a store can be opened", async () => {
    const chat = sellerTools(fresh());
    const schema = (await asSchema(chat.create_store.inputSchema).jsonSchema) as { required?: string[] };
    expect(schema.required).toContain("sellerEmail");
  });

  it("are the six seller tools, with the MCP schemas minus the server-injected storeSlug/adminToken", async () => {
    const chat = sellerTools(fresh());
    expect(Object.keys(chat).sort()).toEqual([...CHAT_TOOLS].sort());
    expect(Object.keys(chat)).not.toContain("mark_test_order");
    expect(Object.keys(chat)).not.toContain("buy_product");
    const mcp = await mcpTools();
    for (const name of CHAT_TOOLS) {
      const m = mcp.find((t) => t.name === name)!.inputSchema as { properties: Record<string, unknown>; required?: string[] };
      const c = (await asSchema(chat[name].inputSchema).jsonSchema) as { properties: Record<string, unknown>; required?: string[] };
      const strip = name === "view_store" || name === "create_store" ? [] : INJECTED_FIELDS;
      const expected = Object.fromEntries(Object.entries(m.properties).filter(([k]) => !(strip as readonly string[]).includes(k)));
      expect(c.properties, name).toEqual(expected);
      expect([...(c.required ?? [])].sort(), name).toEqual((m.required ?? []).filter((k) => !(strip as readonly string[]).includes(k)).sort());
      expect(chat[name].description).toBe(mcp.find((t) => t.name === name)!.description);
    }
  });

  it("never shows the admin token to the model, and injects it into later seller tools", async () => {
    const ctx = fresh();
    const prompts: string[] = [];
    let step = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async ({ prompt }) => {
        prompts.push(JSON.stringify(prompt));
        step++;
        if (step === 1) return call("create_store", { storeName: "Ada Bags", ownerName: "Ada", payoutAddress: PAYOUT, sellerEmail: "ada@example.com" }, "c1");
        if (step === 2) return call("add_product", { name: "Ankara tote", priceNgn: 3000 }, "c2");
        if (step === 3) return call("list_orders", {}, "c3");
        return { content: [{ type: "text", text: "Your store is live!" }], finishReason: finish("stop"), usage, warnings: [] };
      },
    });
    const result = await generateText({
      model,
      system: await systemPrompt(ctx.sid),
      prompt: "I sell ankara bags. Store Ada Bags, I'm Ada, pay me at " + PAYOUT,
      tools: sellerTools(ctx),
      stopWhen,
    });

    const session = await getSellerSession(ctx.sid);
    expect(session?.token).toMatch(/.{16,}/);
    const token = session!.token;
    // Every prompt the model received, and every tool result, is free of the token.
    expect(prompts).toHaveLength(4);
    for (const p of prompts) expect(p).not.toContain(token);
    expect(JSON.stringify(result.steps)).not.toContain(token);
    expect(JSON.stringify(result.response.messages)).not.toContain(token);
    // …yet add_product and list_orders ran against the new store with the injected token.
    const results = result.steps.flatMap((s) => s.toolResults);
    const byName = Object.fromEntries(results.map((r) => [r.toolName, r.output as { ok: boolean; card?: { type: string } }]));
    expect(byName.create_store).toMatchObject({ ok: true, card: { type: "store" } });
    expect(byName.add_product).toMatchObject({ ok: true, card: { type: "product", name: "Ankara tote", price: "₦3,000" } });
    expect(byName.list_orders).toMatchObject({ ok: true });
    expect((await getStore(session!.slug))?.productIds).toHaveLength(1);
  });

  it("can open a second store in the same chat, and 'New store' forgets the current one", async () => {
    const ctx = fresh();
    const tools = sellerTools(ctx);
    const a = await exec(tools, "create_store", { storeName: "First Shop", ownerName: "Ada", payoutAddress: PAYOUT, sellerEmail: "ada@example.com" });
    const b = await exec(tools, "create_store", { storeName: "Second Shop", ownerName: "Ada", payoutAddress: PAYOUT, sellerEmail: "ada@example.com" });
    expect(a).toMatchObject({ ok: true });
    expect(b).toMatchObject({ ok: true, card: { storeName: "Second Shop" } });
    expect((await getSellerSession(ctx.sid))?.slug).toMatch(/second-shop/);
    await clearSellerSession(ctx.sid);
    expect(await getSellerSession(ctx.sid)).toBeNull();
    expect(await exec(tools, "list_orders", {})).toMatchObject({ ok: false });
  });

  it("refuses store-scoped tools until this chat has a store", async () => {
    const out = await exec(sellerTools(fresh()), "add_product", { name: "X", priceNgn: 100, kind: "physical" });
    expect(out).toMatchObject({ ok: false, error: expect.stringMatching(/no store in this chat/) });
  });

  it("stops after MAX_STEPS tool steps", () => {
    expect(MAX_STEPS).toBe(12);
  });
});

describe("chat limits", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("allows 40 messages per IP per day, then refuses with the MCP way in", async () => {
    const ip = fresh().ip;
    for (let i = 0; i < MESSAGES_PER_IP_PER_DAY; i++) expect(await takeMessage(ip)).toBe(true);
    expect(await takeMessage(ip)).toBe(false);
    expect(await takeMessage(fresh().ip)).toBe(true); // other IPs unaffected
    expect(limitMessage("messages").error).toContain("/mcp");
  });

  it("allows 3 new stores per IP per day", async () => {
    const ctx = fresh();
    const tools = sellerTools(ctx);
    for (let i = 0; i < STORES_PER_IP_PER_DAY; i++) {
      const out = await exec(tools, "create_store", { storeName: `Shop ${i}`, ownerName: "Ada", payoutAddress: PAYOUT, sellerEmail: "ada@example.com" });
      expect(out).toMatchObject({ ok: true });
    }
    expect(await canCreateStore(ctx.ip)).toBe(false);
    const blocked = await exec(tools, "create_store", { storeName: "One more", ownerName: "Ada", payoutAddress: PAYOUT, sellerEmail: "ada@example.com" });
    expect(blocked).toMatchObject({ ok: false, error: expect.stringContaining("/mcp") });
  });

  it("a failed create_store doesn't use up the store limit", async () => {
    const ctx = fresh();
    const out = await exec(sellerTools(ctx), "create_store", { storeName: "Bad", ownerName: "Ada", payoutAddress: "0x123" });
    expect(out).toMatchObject({ ok: false, error: expect.stringMatching(/42 characters/) });
    expect(await canCreateStore(ctx.ip)).toBe(true);
  });

  it("blocks once the estimated daily LLM spend reaches the budget", async () => {
    vi.stubEnv("LLM_DAILY_BUDGET_USD", "0.01");
    vi.stubEnv("LLM_PROVIDER", "anthropic");
    vi.stubEnv("LLM_PRICE_INPUT_PER_MTOK", "1");
    vi.stubEnv("LLM_PRICE_OUTPUT_PER_MTOK", "5");
    expect(await overBudget()).toBe(false);
    await recordUsage({ inputTokens: 5_000, outputTokens: 0 }); // $0.005
    expect(await overBudget()).toBe(false);
    await recordUsage({ inputTokens: 0, outputTokens: 1_000 }); // +$0.005 → $0.01
    expect(await overBudget()).toBe(true);
  });

  it("the /api/chat endpoint refuses with 429 and the MCP link once the budget is spent", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-never-used");
    vi.stubEnv("LLM_DAILY_BUDGET_USD", "0.000001");
    await recordUsage({ inputTokens: 1_000, outputTokens: 0 });
    const { POST } = await import("../app/api/chat/route");
    const res = await POST(
      new Request("https://myshopai.store/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ id: "1", role: "user", parts: [{ type: "text", text: "I sell cakes" }] }] }),
      }),
    );
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.kind).toBe("budget");
    expect(body.error).toContain("/mcp");
  });
});
