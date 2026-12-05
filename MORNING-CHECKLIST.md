# Morning checklist (in order)

Deadline: **Mon 7 Dec, 09:00 GMT (10:00 Lagos)**.

## Now (Sat 5 Dec): what's left
Steps 1–7 below are done (live on Brimble, ERC-8004 #10260, two tagged mainnet orders).
- [ ] **Brimble env:** set `DEPOSIT_MNEMONIC` (new, backed up offline), `DEPOSIT_TOLERANCE_BPS=300`, `CRON_SECRET`,
      `ENABLE_INTERNAL_TICKER=true`; optionally `SENDBYTE_API_KEY` + `EMAIL_FROM`. Redeploy.
- [ ] **Manual test on mainnet (about 5 USD₮ total):**
  1. After the redeploy, check that the logs show `[tick] internal ticker on`. Then
     `curl -X POST https://myshopai.store/api/cron/tick -H "x-cron-secret: $CRON_SECRET"` should return `"ran":true`
     (or `false` if the internal ticker held the lock that second).
  2. **Exchange-style deposit:** open a ₦3,000 product in a browser *without* a wallet, check out, then withdraw the
     shown USD₮ amount from an exchange (network **Celo**) or MiniPay to the order's deposit address. The page should
     flip to paid within about 5s of arrival, then to completed. On Celoscan, the *sweep* tx comes from the deposit
     address, pays its fee in USD₮ and ends with the tag. /proof should show `sweep · tagged ✓`.
  3. **Browser x402:** a second order, paid with the wallet button. It should complete, with payout and tags on /proof.
  4. **Forced failure → refund:** a third order. Put your own wallet as the refund address, pay with the wallet
     button, *then also* send 0.1 USD₮ to that order's deposit address (a double payment). Within about a minute,
     the tick should sweep it and send it back to you: a tagged refund tx, also listed on the order page.
  5. Run `mark_test_order` on these orders if you don't want them in /proof totals. Then open the seller dashboard
     link from `create_store` (or `/dashboard/<slug>` + paste the token) and check earnings and receipts.
- [ ] **On-site assistant:** set `ANTHROPIC_API_KEY` (or `LLM_PROVIDER=google` + `GOOGLE_GENERATIVE_AI_API_KEY`),
      `LLM_DAILY_BUDGET_USD`, `TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET`, and the five `R2_*` vars. Redeploy, then:
  1. On myshopai.store in a private window, tap "I sell ankara bags". The Turnstile check passes and a reply streams in.
  2. Answer one question at a time, give your MiniPay address. A green "store is live" card appears with Open my store,
     Share on WhatsApp and My dashboard; the dashboard opens with your orders, no token pasted.
  3. Tap the camera, send a product photo, accept the suggested name, give a price. A product card with the photo
     appears; open it and check the photo, name and price on the product page.
- [ ] Mark any test orders with `mark_test_order` so /proof shows only real ones.
- [ ] Real seller + 3–5 real buyers (step 8), demo video, Loops form, X post.
- [ ] Self Agent ID registration for the buyer agent when the passport is back (step 9).

## 1. Enroll + repo (10 min)
- [ ] Enroll on Loops House. Copy your **attribution tag code**.
- [ ] Create a **public** GitHub repo called `kasuwa`, then push this folder:
  `git init && git add . && git commit -m "MyShop AI" && git remote add origin … && git push -u origin main`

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
- [ ] Add every var from your `.env`. Set `PUBLIC_URL=https://myshopai.store`.
- [ ] Redeploy, then open the site. The home page should load.

## 6. Identity + registration (10 min)
- [ ] With `PUBLIC_URL=https://myshopai.store` in your local `.env`, run `npm run register-agent`. Put the printed id in `ERC8004_AGENT_ID` (both locally and on the host).
- [ ] On Loops House: add the agent wallet to your entry, and register it as your **x402 PayTo address**.

## 7. Connect Claude + make the real store (15 min)
- [ ] Claude → Settings → Connectors → Add custom connector → `https://myshopai.store/mcp`
- [ ] Get **one real seller** (a friend who sells something), plus their Celo wallet address (MiniPay works).
- [ ] In Claude: "Create a store for <name>'s <business>. Payout address 0x…" → add 2–4 products priced at ₦3,000 or more.

## 8. Real orders (Sat–Sun)
- [ ] 3–5 people pay through the store link with MiniPay or MetaMask (USD₮ on Celo). Test one yourself first.
- [ ] Watch each order page: payment → conversion → payout. If one says *needs attention*, ask Claude to `retry_order`.
- [ ] Ask the seller for a one-line quote ("I got paid ₦25,000 for a bag from my cousin in London").

## 9. Self Agent ID buyer (optional, for the 2nd track)
- [ ] `npm run wallet` again → `BUYER_PRIVATE_KEY` (the demo shopping agent). Fund it with about 5 USD₮.
- [ ] Register that key at https://app.ai.self.xyz. Scanning your passport in the Self app is required on mainnet.
- [ ] `PUBLIC_URL=https://myshopai.store npm run agent-buyer -- <productId> "Name" "+234…" "Address"`
- [ ] Show that an **unsigned** request gets refused (403 `self_agent_id_required`). That's the "decides which agents get served" part.

## Demo video (2–3 min)
1. Problem (15s): Instagram sellers can't take dollar payments from the diaspora.
2. Claude chat (45s): "Make me a store…" → tools run → open the store link.
3. Buyer pays in MiniPay (30s): gasless USD₮ → the order page ticks through convert → payout.
4. Celoscan (20s): Textile swap + cNGN payout, both tagged.
5. Agent buyer (30s): Self-verified agent buys; unverified agent gets refused.
6. Real seller (15s): name, product, what they received.

## What was tested here, and what wasn't
- ✅ Typecheck, production build and `npm test` (35 offline Vitest tests) pass.
- ✅ Live on mainnet: x402 payment → Textile swap → cNGN payout, tagged (two orders); refused-agent 403s; ERC-8004 registration.
- ✅ Offline tests: deposit index never reused (also under concurrency), one deposit can't pay two orders, settlement
  idempotent, BigInt tolerance math, parallel ticks run once, sweep/top-up/refund all tagged, test orders left out of /proof.
- ✅ Locally rendered: share cards (1200×630), /proof, seller dashboard; tag decoding checked against a real mainnet payout.
- ⚠️ **Not yet run on mainnet:** the deposit sweep with gas in USD₮ (fee abstraction) and its CELO top-up fallback;
  refunds; the exchange hot-wallet heuristic (nonce ≥ 1000 or contract → no blind refund); SendByte emails.
