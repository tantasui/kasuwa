/**
 * Checkout for AI agents. Self Agent ID decides who gets served, and how much:
 *  - Unverified agents → refused (403), unless the order is under UNVERIFIED_AGENT_MAX_USDT.
 *  - Verified agents → served up to a per-person budget (SELF_HUMAN_DAILY_MAX_USDT, rolling 24h).
 *    The budget is keyed by the human's Self nullifier, so every agent the same person
 *    runs draws on one shared limit (429 once it is used up).
 * Response includes an x402 URL; the agent pays it with any x402 client.
 */
import { z } from "zod";
import { formatUnits } from "viem";
import { describeOrder, startCheckout } from "@/lib/checkout";
import { config } from "@/lib/config";
import { priceNgnInUsdt } from "@/lib/pricing";
import { getProduct } from "@/lib/store";
import { identifyAgent } from "@/lib/self";
import { humanBudget, recordHumanOrder } from "@/lib/human-limits";

export const dynamic = "force-dynamic";

const Body = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(1).max(100).default(1),
  /** Who the order is for (the human the agent is shopping for) and how to deliver. */
  deliverTo: z.object({
    name: z.string().min(1).max(80),
    contact: z.string().min(3).max(120),
    /** Optional: the human's email for the receipt (and digital download). */
    email: z.string().email().optional(),
    address: z.string().max(300).optional(),
  }),
  note: z.string().max(300).optional(),
});

export async function POST(req: Request) {
  const raw = await req.text();
  const identity = await identifyAgent(req, raw);

  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(JSON.parse(raw || "{}"));
  } catch (e) {
    return Response.json({ error: "Invalid body", detail: (e as Error).message }, { status: 400 });
  }

  const product = await getProduct(body.productId);
  if (!product) return Response.json({ error: "Product not found" }, { status: 404 });
  let price;
  try {
    price = await priceNgnInUsdt(product.priceNgn * body.quantity);
  } catch (e) {
    return Response.json({ error: "no_live_quote", message: (e as Error).message }, { status: 503, headers: { "retry-after": "60" } });
  }
  const priceUsdt = Number(formatUnits(price.usdtAmount, 6));

  // ── Self Agent ID decides who gets served ──
  if (identity.verified && identity.humanId) {
    // One budget per person, shared by all of their agents.
    const budget = await humanBudget(identity.humanId);
    if (priceUsdt > budget.remainingUsdt) {
      return Response.json(
        {
          error: "per_person_limit_reached",
          message:
            `The person behind this agent can spend up to ${budget.capUsdt} USD₮ per 24h at MyShop AI, shared across all ` +
            `of their agents (${identity.agentCount ?? 1} registered). ${budget.spentUsdt} USD₮ is already used or ` +
            `held by open orders; this order needs ${priceUsdt}.`,
          budget,
        },
        { status: 429 },
      );
    }
  } else {
    // Limited service for unverified agents: only small orders, if allowed at all.
    const cap = config.unverifiedAgentMaxUsdt;
    if (priceUsdt > cap) {
      return Response.json(
        {
          error: "self_agent_id_required",
          message:
            "This store only sells to agents with a verified human behind them. Register your agent with Self Agent ID " +
            "(https://app.ai.self.xyz) and sign requests with @selfxyz/agent-sdk.",
          reason: identity.reason,
          unverifiedLimitUsdt: cap,
        },
        { status: 403 },
      );
    }
  }

  try {
    const { order } = await startCheckout({
      productId: body.productId,
      quantity: body.quantity,
      buyer: { ...body.deliverTo, note: body.note },
      channel: "agent",
      agent: identity.address
        ? { address: identity.address, verified: identity.verified, agentId: identity.agentId, humanId: identity.humanId }
        : undefined,
    });
    if (identity.verified && identity.humanId) await recordHumanOrder(identity.humanId, order.id);
    return Response.json(
      { ...describeOrder(order), agentVerified: identity.verified, sharedAgentsForThisPerson: identity.agentCount, next: `POST ${describeOrder(order).x402} with an x402 client` },
      { status: 201 },
    );
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
