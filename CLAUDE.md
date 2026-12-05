# MyShop AI — notes for Claude Code

Hackathon project: Celo "Agents Open for Business" (closes **Mon 7 Dec 2026, 09:00 GMT**).
Tracks: Stablecoin Corridors (Textile FX) + Self Agent ID. Celo **mainnet** only.

## Before changing chain code
Install the Celo skills and treat Celopedia as the source of truth:
```bash
npx openskills install celo-org/agent-skills -g
npx skills add celo-org/celopedia-skills
```
Relevant skills: `x402`, `8004`, `viem`, `celo-stablecoins`; Celopedia refs `ai-agents.md`,
`attribution-tags.md`, `self-agent-id.md`, `contracts.md`.
External docs: Textile RFQ v2 https://docs.textilecredit.com/api/v2/rfq.html ·
x402 on Celo https://x402.celo.org/skill.md · Self Agent ID https://docs.self.xyz/agent-id

## Hard rules
- Every transaction the agent wallet sends goes through `sendTagged`/`writeTagged` in `lib/chain.ts`
  (ERC-8021 attribution suffix). An untagged mainnet tx can never be credited later.
- USD₮ on Celo is `0x4806…3D5e`, **6 decimals**, EIP-712 domain `{ name: "Tether USD", version: "1" }`.
  Never use the 18-decimal fee-currency adapter `0x0E2A…6f72`.
- cNGN `0xF682…1a4f`, 6 decimals. Textile corridor on Celo: cNGN ⇄ USDT. Min ~$1 notional.
- Textile quotes are bound to the taker wallet (= agent wallet). Broadcast `transactions.swap`
  exactly as returned (plus our suffix if Textile didn't add one). Never execute `quote.encodedOrder`.
- x402: v2 `@x402/*` packages only. Payments go to the agent wallet (payTo), settled by api.x402.celo.org.
- Don't commit `.env`.

## Map
- `lib/mcp.ts` MCP tools · `app/mcp/route.ts` stateless Streamable HTTP endpoint
- `lib/checkout.ts` order creation/pricing · `lib/pricing.ts` NGN→USD₮ via Textile preview
- `app/api/orders/[id]/pay/route.ts` x402 payment → `after()` → `lib/settlement.ts`
- `lib/textile.ts` RFQ v2 client · `lib/self.ts` Self Agent ID verify · `lib/db.ts` Upstash/file KV
- `scripts/` wallet, textile-check, register-agent, update-agent-uri (ERC-8004 setAgentURI), agent-buyer

## Commands
`npm run dev` · `npm run build` · `npm run typecheck` · `npm run textile-check [-- --firm|--swap]`
