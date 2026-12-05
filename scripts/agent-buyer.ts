/**
 * Demo: an AI agent shopping a MyShop AI store on its owner's behalf.
 *  1. Signs its request with Self Agent ID (proves a real human stands behind it).
 *  2. Creates an order at POST /api/agent/orders.
 *  3. Pays the order's x402 URL in USD₮ (gasless, EIP-3009).
 *
 *   BUYER_PRIVATE_KEY=0x… npm run agent-buyer -- <productId> "<deliver-to name>" "<phone>" "<address>"
 *
 * The buyer key should be the agent key you registered with Self Agent ID
 * (or set UNVERIFIED_AGENT_MAX_USDT on the server to allow small unverified orders).
 */
import "./env";
import { getAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { SelfAgent } from "@selfxyz/agent-sdk";
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";

const BASE = (process.env.PUBLIC_URL ?? "http://localhost:3000").replace(/\/$/, "");
const USDT = getAddress("0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e");

async function main() {
  const [productId, name = "Demo Buyer", contact = "+2340000000000", address = "Lagos"] = process.argv.slice(2);
  if (!productId) throw new Error("Usage: npm run agent-buyer -- <productId> [name] [phone] [address]");
  const key = process.env.BUYER_PRIVATE_KEY as `0x${string}`;
  if (!key) throw new Error("Set BUYER_PRIVATE_KEY");

  const account = privateKeyToAccount(key);
  const self = new SelfAgent({ privateKey: key, network: (process.env.SELF_NETWORK as any) ?? "mainnet" });
  console.log(`Agent ${account.address} shopping at ${BASE}`);

  // 1+2: signed order request
  const res = await self.fetch(`${BASE}/api/agent/orders`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ productId, quantity: 1, deliverTo: { name, contact, address }, note: "Ordered by my AI agent" }),
  });
  const order = await res.json();
  if (!res.ok) throw new Error(`Order refused (${res.status}): ${JSON.stringify(order)}`);
  console.log(`Order ${order.orderId}: ${order.item} for ${order.buyerPays} (verified agent: ${order.agentVerified})`);

  // 3: pay over x402
  const client = new x402Client();
  client.setSpendControls({
    allowedAssets: [{ network: "eip155:42220", asset: USDT, maxAmountPerPayment: "100000000" }], // ≤ 100 USD₮
    maxAmountPerPayment: "$100",
  } as any);
  client.register("eip155:42220", new ExactEvmScheme(account, { rpcUrl: "https://forno.celo.org" }));
  const payFetch = wrapFetchWithPayment(fetch, client);
  const paid = await payFetch(order.x402, { method: "POST" });
  const body = await paid.json();
  console.log(`Pay → ${paid.status}:`, body.message ?? body);
  console.log(`Track it: ${order.payPage}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
