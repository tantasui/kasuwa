# Kasuwa

**Open a store in a chat. Get paid in naira.**

Kasuwa ("market" in Hausa) is an AI agent that opens online stores for small sellers, sells to people *and* to other AI agents anywhere in the world, and pays the seller in naira.

- A seller talks to Claude: *"Make me a store for my ankara bags, ₦25k each."* Claude calls Kasuwa's MCP server, and the store is live.
- A buyer anywhere (say, a Nigerian abroad buying for family at home) pays in **USD₮ on Celo** using x402. It's gasless, and any Celo wallet works.
- The Kasuwa agent converts USD₮ → **cNGN on Textile FX** and pays the seller's own wallet **exactly the naira price**.
- AI agents can shop too. **Self Agent ID** decides which agents get served: only agents with a verified human behind them.

Built for Celo's *Agents Open for Business* hackathon. Tracks: **Stablecoin Corridors (Textile FX)** and **Self Agent ID: Verified Agent Payments**.

## How it works

```
Seller ──(Claude + MCP)──▶ create_store / add_product ──▶ storefront page
Buyer  ──(browser wallet)─┐
Agent  ──(Self Agent ID)──┴▶ order (price locked 15 min)
                              │  x402 v2, USD₮, EIP-3009 (gasless for the buyer)
                              ▼
                     Kasuwa agent wallet  ──▶ Textile FX RFQ: USD₮ → cNGN   (tagged tx)
                                          ──▶ cNGN transfer to seller wallet (tagged tx)
```

| Piece | Where |
|---|---|
| MCP server (Streamable HTTP) at `/mcp` | `app/mcp/route.ts`, `lib/mcp.ts` |
| x402 seller (manual verify/settle, Celo facilitator) | `lib/x402.ts`, `app/api/orders/[id]/pay/route.ts` |
| Textile FX RFQ v2 taker (TakerControl proof, approve, swap, submit) | `lib/textile.ts` |
| Settlement pipeline (convert, then pay seller) | `lib/settlement.ts` |
| ERC-8021 attribution on **every** agent tx | `lib/chain.ts` → `sendTagged` |
| Self Agent ID gate for agent buyers | `lib/self.ts`, `app/api/agent/orders/route.ts` |
| ERC-8004 registration | `scripts/register-agent.ts` |
| Demo buyer agent (Self-signed + x402) | `scripts/agent-buyer.ts` |

### MCP tools

Seller tools: `create_store`, `add_product`, `update_product`, `list_orders`, `retry_order`
Buyer tools: `find_products`, `view_store`, `buy_product`, `order_status`
Other: `agent_info`

### Pricing

Sellers price in whole naira. At checkout, Kasuwa asks Textile FX for an indicative exact-output price (how much USD₮ buys exactly ₦X of cNGN), adds `PRICE_BUFFER_BPS` (default 1.5%), and locks it for 15 minutes. At settlement it requests a **firm** exact-output quote, so the seller receives exactly the listed naira amount. The buffer covers rate moves and Textile's fee, and whatever is left over stays in the agent wallet as float. Textile's minimum is about $1 per conversion.

## Run locally

```bash
npm install
cp .env.example .env      # fill it in (see the checklist below)
npm run wallet            # generates the agent wallet key
npm run dev               # http://localhost:3000, MCP at http://localhost:3000/mcp
npm run textile-check     # live indicative USD₮→cNGN price
```

Claude chat can only reach a public HTTPS URL, so deploy before connecting it (see below).

## Deploy (Vercel + Upstash, both free)

1. Push this repo to a **public** GitHub repo (the hackathon requires it).
2. On vercel.com, import the repo.
3. In Vercel → Storage, add an **Upstash Redis** database. It sets `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` for you.
4. Add the other env vars from `.env.example`. Set `PUBLIC_URL` to your Vercel URL.
5. Redeploy. Then in Claude go to Settings → Connectors → Add custom connector → `https://YOUR-APP.vercel.app/mcp`.

## Tagging

Every transaction the agent sends (Textile approval, Textile swap, cNGN payout, ERC-8004 registration) has the ERC-8021 suffix for `ATTRIBUTION_CODE` appended to its calldata. Check any tx:

```ts
import { verifyTx } from "@celo/attribution-tags";
await verifyTx({ client, hash }); // → { codes: ["your_code"], schemaId: 0 }
```

Buyer x402 payments are settled by Celo's facilitator, which can't write tags yet. The 402 response declares our code through the `builder-code` extension, and **the agent wallet is the x402 PayTo address**, so register it as your PayTo address on Loops House.

## License

MIT
