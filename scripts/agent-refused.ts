/**
 * Demo: agents without a verified human behind them get turned away.
 *  A. an agent that sends no Self Agent ID signature at all
 *  B. an agent that signs correctly with the Self SDK, but whose key no human ever verified
 * Both should get 403 self_agent_id_required from POST /api/agent/orders.
 *
 *   npm run agent-refused -- <productId>
 */
import "./env";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { SelfAgent } from "@selfxyz/agent-sdk";

const BASE = (process.env.PUBLIC_URL ?? "http://localhost:3000").replace(/\/$/, "");

async function show(label: string, res: Response) {
  const j = await res.json().catch(() => ({}));
  console.log(`\n${label}`);
  console.log(`  → HTTP ${res.status} ${j.error ?? ""}`);
  if (j.reason) console.log(`  → reason: ${j.reason}`);
  if (j.message) console.log(`  → ${j.message}`);
}

async function main() {
  const productId = process.argv[2];
  if (!productId) throw new Error("Usage: npm run agent-refused -- <productId>");
  const url = `${BASE}/api/agent/orders`;
  const body = JSON.stringify({ productId, quantity: 1, deliverTo: { name: "Bot", contact: "bot@example.com" } });
  console.log(`Trying to buy ${productId} at ${url}`);

  await show(
    "A. Agent with no Self Agent ID",
    await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body }),
  );

  const key = generatePrivateKey();
  const agent = new SelfAgent({ privateKey: key, network: "mainnet" });
  await show(
    `B. Agent ${privateKeyToAccount(key).address} signing with the Self SDK, no verified human behind it`,
    await agent.fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body }),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
