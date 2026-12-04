# Morning checklist (in order)

Deadline: **Mon 7 Dec, 09:00 GMT (10:00 Lagos)**. Do steps 1–5 today. Each one unblocks the next.

## 1. Enroll + repo (10 min)
- [ ] Enroll on Loops House. Copy your **attribution tag code**.
- [ ] Create a **public** GitHub repo called `kasuwa`, then push this folder:
  `git init && git add . && git commit -m "Kasuwa" && git remote add origin … && git push -u origin main`

## 2. Wallet + env (10 min)
- [ ] `npm install`
- [ ] `cp .env.example .env`
- [ ] `npm run wallet` → put the key in `AGENT_PRIVATE_KEY`. Write the address down: this is the **agent wallet**.
- [ ] Set `ATTRIBUTION_CODE` to your Loops House code.
- [ ] Fund the agent wallet on **Celo mainnet** with about 1–2 CELO for gas (faucet code `PM2M4C` at app.faucetdrops.io) and about 5 USD₮ as float (faucet code `QXO4ND`).

## 3. Prove the corridor works (15 min). This is the most important test.
- [ ] `npm run textile-check`: indicative price. If you see NO QUOTE, makers are offline, so try again later.
- [ ] `npm run textile-check -- --firm`: firm quote bound to your wallet (sends nothing).
- [ ] `npm run textile-check -- --swap`: your **first real tagged Textile conversion** (₦5,000, about $3).
      Open the tx on celoscan and confirm it worked.

## 4. x402 key (5 min)
- [ ] Go to https://x402.celo.org → connect any wallet → Create API key → put it in `X402_API_KEY`.

## 5. Deploy (20 min)
- [ ] vercel.com → Import the GitHub repo.
- [ ] Storage → add **Upstash Redis** (free). It fills in the two `UPSTASH_*` vars.
- [ ] Add every var from your `.env`. Set `PUBLIC_URL=https://<your-app>.vercel.app`.
- [ ] Redeploy, then open the site. The home page should load.

## 6. Identity + registration (10 min)
- [ ] With `PUBLIC_URL` set to the Vercel URL in your local `.env`, run `npm run register-agent`. Put the printed id in `ERC8004_AGENT_ID` (both locally and on Vercel).
- [ ] On Loops House: add the agent wallet to your entry, and register it as your **x402 PayTo address**.

## 7. Connect Claude + make the real store (15 min)
- [ ] Claude → Settings → Connectors → Add custom connector → `https://<your-app>.vercel.app/mcp`
- [ ] Get **one real seller** (a friend who sells something), plus their Celo wallet address (MiniPay works).
- [ ] In Claude: "Create a store for <name>'s <business>. Payout address 0x…" → add 2–4 products priced at ₦3,000 or more.

## 8. Real orders (Sat–Sun)
- [ ] 3–5 people pay through the store link with MiniPay or MetaMask (USD₮ on Celo). Test one yourself first.
- [ ] Watch each order page: payment → conversion → payout. If one says *needs attention*, ask Claude to `retry_order`.
- [ ] Ask the seller for a one-line quote ("I got paid ₦25,000 for a bag from my cousin in London").

## 9. Self Agent ID buyer (optional, for the 2nd track)
- [ ] `npm run wallet` again → `BUYER_PRIVATE_KEY` (the demo shopping agent). Fund it with about 5 USD₮.
- [ ] Register that key at https://app.ai.self.xyz. Scanning your passport in the Self app is required on mainnet.
- [ ] `PUBLIC_URL=https://<your-app>.vercel.app npm run agent-buyer -- <productId> "Name" "+234…" "Address"`
- [ ] Show that an **unsigned** request gets refused (403 `self_agent_id_required`). That's the "decides which agents get served" part.

## Demo video (2–3 min)
1. Problem (15s): Instagram sellers can't take dollar payments from the diaspora.
2. Claude chat (45s): "Make me a store…" → tools run → open the store link.
3. Buyer pays in MiniPay (30s): gasless USD₮ → the order page ticks through convert → payout.
4. Celoscan (20s): Textile swap + cNGN payout, both tagged.
5. Agent buyer (30s): Self-verified agent buys; unverified agent gets refused.
6. Real seller (15s): name, product, what they received.

## What was tested here, and what wasn't
- ✅ Typecheck and production build pass.
- ✅ The MCP server handles initialize, tools/list, create_store, add_product and buy_product.
- ✅ The full x402 flow (402 → sign → verify → settle → paid → background settlement) ran end to end against a **mock** facilitator.
- ✅ Attribution suffix encodes and decodes correctly.
- ⚠️ **Not run live:** Textile FX, the real x402 facilitator and Self Agent ID verification. The build machine couldn't reach those hosts. Step 3 is your live Textile test, so do it first.
- ⚠️ Check that MiniPay's in-app browser signs the x402 payment (EIP-712). If it doesn't, use MetaMask mobile.
