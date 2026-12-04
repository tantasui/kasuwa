/**
 * Checkout for AI agents. Self Agent ID decides who gets served:
 *  - Agents with a verified human behind them (Self Agent ID on Celo) → served.
 *  - Unverified agents → refused, unless the order is under UNVERIFIED_AGENT_MAX_USDT.
 * Response includes an x402 URL; the agent pays it with any x402 client.
 */
import { z } from "zod";
import { formatUnits } from "viem";
import { describeOrder, startCheckout } from "@/lib/checkout";
import { config } from "@/lib/config";
import { priceNgnInUsdt } from "@/lib/pricing";
import { getProduct } from "@/lib/store";
import { identifyAgent } from "@/lib/self";

export const dynamic = "force-dynamic";

const Body = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(1).max(100).default(1),
  /** Who the order is for (the human the agent is shopping for) and how to deliver. */
  deliverTo: z.object({
    name: z.string().min(1).max(80),
    contact: z.string().min(3).max(120),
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

  if (!identity.verified) {
    // Limited service for unverified agents: only small orders, if allowed at all.
    const product = await getProduct(body.productId);
    if (!product) return Response.json({ error: "Product not found" }, { status: 404 });
    const price = await priceNgnInUsdt(product.priceNgn * body.quantity);
    const cap = config.unverifiedAgentMaxUsdt;
    if (Number(formatUnits(price.usdtAmount, 6)) > cap) {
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
      agent: identity.address ? { address: identity.address, verified: identity.verified, agentId: identity.agentId } : undefined,
    });
    return Response.json(
      { ...describeOrder(order), agentVerified: identity.verified, next: `POST ${describeOrder(order).x402} with an x402 client` },
      { status: 201 },
    );
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
