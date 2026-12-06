# MyShop AI

**Open a store in a chat. Get paid in naira.**

MyShop AI (formerly Kasuwa, "market" in Hausa) is an AI agent that runs online stores for small Nigerian sellers. A seller tells the assistant on [myshopai.store](https://myshopai.store/chat), or Claude over MCP, what they sell, and the store is live. Buyers anywhere pay in **USD₮ on Celo** over x402, and the agent converts it on **Textile FX** and pays the seller's own wallet **exactly the naira price** in cNGN. AI agents can shop too, and **Self Agent ID** decides which ones get served and how much they can spend.

- **Live:** https://myshopai.store · seller chat: [myshopai.store/chat](https://myshopai.store/chat) · MCP server: `https://myshopai.store/mcp`
- **Repo:** https://github.com/tantasui/myshopai
- **Proof:** [myshopai.store/proof](https://myshopai.store/proof): live totals and every order's Celoscan receipts, each agent tx checked for our tag ([JSON](https://myshopai.store/api/proof))
- **Agent wallet / x402 PayTo:** [`0x8CB78fb7e5F84Ca252937D1aEE3D57DE873d77A7`](https://celoscan.io/address/0x8CB78fb7e5F84Ca252937D1aEE3D57DE873d77A7)
- **ERC-8004 agent:** #10260 ([registration tx](https://celoscan.io/tx/0xeed7030f3eaa48adbabe5a2a87d3d8e1a32364c5ea2a447b4859531cb21ade45))
- **Attribution tag:** `celo_c5d76f6c4363`, on every transaction the agent sends
- **Self-verified shopping agent (demo):** Self Agent ID #270, `0xbDB42C81DaE1C877F0f99a133984B0EE6C29E04D`

Built for Celo's *Agents Open for Business* hackathon. Tracks: **Stablecoin Corridors (Textile FX)** and **Self Agent ID: Verified Agent Payments**.

## The problem

A seller on Instagram or WhatsApp in Lagos has customers abroad (cousins in London, friends in Houston) who want to buy for family at home. Today that sale needs a bank transfer, a remittance app or a middleman, takes days and loses 5–10% to FX spreads. Many sellers simply turn diaspora buyers away.

With MyShop AI the buyer pays dollars from any Celo wallet, without gas, and the seller has naira in their wallet seconds later. In our mainnet test orders, the time from payment to seller payout was **7 seconds**.

## Proof on Celo mainnet

**8 completed orders, ₦16,800 paid to sellers, 8 Textile FX conversions** so far (6 Dec 2026). Live totals and every receipt: [myshopai.store/proof](https://myshopai.store/proof); a snapshot with every hash is in [ORDERS.md](ORDERS.md). Three of them, bought three different ways:

| | Digital: Jollof Recipe Ebook | Physical: Ankara Tote | Physical: 12kg Kettlebell |
|---|---|---|---|
| Bought by | A person, in the browser | A person, through Claude | **Self-verified AI agent #270** |
| Order | `ord_1dfffcc27a45` | [`ord_658492244ff3`](https://myshopai.store/orders/ord_658492244ff3) | [`ord_2a38ff9abcfc`](https://myshopai.store/orders/ord_2a38ff9abcfc) |
| Buyer pays USD₮ (x402) | 2.1 · [0xf4d6…04fc](https://celoscan.io/tx/0xf4d6f07f099c5fcea240dfb3cf42e9daf298bbfccbb94635f5fca2518d1104fc) | 2.1 · [0xaefe…666a](https://celoscan.io/tx/0xaefe755d834ec0dc93242680b472bca0ca089f98cb00517c90700d7ad35d666a) | 1.26 · [0x0168…bf1c](https://celoscan.io/tx/0x0168d1c8928e9dac5f04446f350b8784cd7e0343924018f7bde362e618b9bf1c) |
| Textile FX: USD₮ → exact naira in cNGN | [0x6978…d7c8](https://celoscan.io/tx/0x6978c7a8be918790c1c2904e21e98b37f6d786b59994d441ee484af4aa49d7c8) | [0x1a46…4af7](https://celoscan.io/tx/0x1a4634cf3e162ddae14e8f0673b8f0ade97c94a72489086cf85f6c2eb2394af7) | [0xe735…a670](https://celoscan.io/tx/0xe7350a25b30effdae5e16bcdd4bba2fd28f7f6e768759f7db776933cd754a670) |
| Seller receives cNGN | ₦3,000 · [0x089e…56fd](https://celoscan.io/tx/0x089ea4ef6956ef19b7e3af0aa01343c97858367177884656c3acfb9db3f656fd) | ₦3,000 · [0x305c…d118](https://celoscan.io/tx/0x305ca4c3a5d78c69f40d6775b15ffbe47ff9224ae303e1f2c405fee1752fd118) | ₦1,800 · [0xa868…e5e4](https://celoscan.io/tx/0xa868555dfd6c796ca7e8802995714a50477f6765a6a4f804236f75cd3482e5e4) |
| Delivery | Download link handed over on payment | Address passed to the seller | Address passed to the seller |

The Textile approvals, swaps and payouts all carry `celo_c5d76f6c4363`. Buyer payments are settled by Celo's x402 facilitator, which cannot write tags yet; they are paid to the agent wallet, which is the registered PayTo address.

## How it works

```
Seller ──(on-site chat, or Claude + MCP)──▶ create_store / add_product ──▶ storefront page
Buyer  ──(browser wallet)─┐
Agent  ──(Self Agent ID)──┴▶ order (USD₮ price locked 15 min)
                              │  x402 v2, USD₮, EIP-3009 (gasless for the buyer)
                              ▼
                     MyShop AI agent wallet ──▶ Textile FX RFQ: USD₮ → cNGN   (tagged tx)
                                         ──▶ cNGN transfer to seller wallet (tagged tx)
                                         ──▶ digital goods: link/code handed to the buyer
```

1. **Checkout.** Sellers price in whole naira. MyShop AI asks Textile for an indicative exact-output quote (how much USD₮ buys exactly ₦X of cNGN), adds a 1.5% buffer (`PRICE_BUFFER_BPS`), and locks that USD₮ price for 15 minutes. There is **no fallback rate**: if Textile can't quote, no order is taken, so nobody pays at a guessed rate (pages then show the naira price only). The buyer gives an email for their receipt.
2. **Payment.** Two ways, same order:
   - **x402:** people pay from the order page with MetaMask, Rabby or another Celo wallet; agents pay with any x402 v2 client. Celo's facilitator settles to the agent wallet.
   - **Pay by address:** every order also gets its own USD₮ deposit address (QR code, copy button). Buyers can send from *any* wallet or straight from an exchange (Binance, Bybit…) without connecting anything. The page polls every 5s; up to 3% short still counts (exchange fees). The deposit is then swept to the agent wallet in **one tagged transfer with gas paid in USD₮** (Celo fee abstraction), with a tagged CELO top-up as fallback.
3. **Conversion.** The agent requests a **firm** exact-output Textile quote bound to its own wallet, approves if needed, and broadcasts Textile's swap transaction with our tag appended.
4. **Payout.** The agent sends exactly the order's naira amount of cNGN to the seller's payout wallet. Whatever is left of the buffer stays in the agent wallet as float.
5. **Delivery.** Physical orders give the seller the buyer's address. Digital products carry a private link or code that only the seller and paid orders can see. It is returned on the order page, in the x402 payment response and in the buyer's receipt email the moment payment settles.
6. **Emails** (SendByte, branded like the site). The seller gets *New order* (with delivery details), *You were paid* and refund notices; the buyer gets a receipt (with the download for digital goods) and refund notices. Sellers must give an email to open a store, and buyers to check out.

## The on-site seller assistant

Sellers don't need Claude: the chat on the landing page (full screen at [/chat](https://myshopai.store/chat)) builds the store. One message with the details is enough: it opens the store and lists the product without further questions, and asks one question at a time for anything missing. It runs on the Vercel AI SDK (`LLM_PROVIDER=anthropic|google`; `claude-haiku-5-5` by default, `gemini-3.5-flash` for Google) and uses the **same tool code as the MCP server** (`lib/tools.ts`), limited to the seller tools: `create_store`, `add_product`, `update_product`, `update_store`, `view_store`, `list_orders`.

- **The admin token never reaches the model.** `create_store`'s token is stripped from what the model sees and kept server-side under the chat's httpOnly session cookie; the store tools take no `storeSlug`/`adminToken` input and the server injects both. The "My dashboard" button goes through `/api/chat/dashboard`, which redirects with the token in the URL fragment. A test runs a full multi-step conversation against a mock model and checks every prompt for the token.
- **Photos** go to Cloudflare R2 (JPEG/PNG/WebP, 5 MB max, checked by their bytes) and are shown to the model, which suggests a name and description and uses the public URL as the product image. Without R2 the upload button is hidden and sellers paste image links.
- **New store:** a seller can open another store in the same chat, or press *New store* to start over; earlier stores stay live.
- **Limits:** an optional Cloudflare Turnstile check before the first message, 40 messages, 3 new stores (`CHAT_STORES_PER_IP_PER_DAY`) and 20 photos per IP per day, and a global daily budget (`LLM_DAILY_BUDGET_USD`) estimated from token usage. Every refusal points to the MCP connector instead.

## When something goes wrong

A job (`lib/tick.ts`) runs every minute, in-process (`ENABLE_INTERNAL_TICKER=true`) and/or via `POST /api/cron/tick` with the `CRON_SECRET` header. A Redis lock means only one instance ticks at a time.

- **Late or partial deposits** are watched for 24 hours after the price lock. Short payments show as *underpaid* with the amount still owed. Late ones are checked against a fresh quote.
- **Failed settlements** (e.g. Textile briefly has no quote, or a maker's swap reverts) retry with a fresh quote after 2, 5, 10, 20 and 30 minutes. After 6 failures, and only before the swap has run, the buyer is refunded. Meanwhile the buyer's page says their payment is safe instead of showing the raw error. This happened on mainnet: a maker's cNGN allowance was 0 and the swap reverted with `TRANSFER_FROM_FAILED`; the retry two minutes later filled with a new quote and the order completed.
- **Refunds** (failed orders, late payments more than 5% short, the excess of a payment more than 10% over the price, a second payment for the same order) are tagged USD₮ transfers to:
  1. the refund address the buyer gave;
  2. otherwise the x402 payer;
  3. otherwise the deposit's sender, unless it looks like an exchange hot wallet.

  If there is no safe address, the order waits as *refund_pending* until the buyer enters one on the order page or through Claude (`set_refund_address`).
- **Sellers** get a private dashboard (`/dashboard/<store>#token=…`, the token never reaches the server) with earnings, delivery details, receipts and a Retry button, plus the emails above when `SENDBYTE_API_KEY` is set.

## Self Agent ID: who gets served, and how much

`POST /api/agent/orders` is the checkout for AI agents. The human proof changes what happens:

| Agent | Result |
|---|---|
| No Self Agent ID signature | **403** `self_agent_id_required` |
| Signs correctly with the Self SDK, but no verified human behind its key | **403** `self_agent_id_required` ("Agent not verified on-chain") |
| Verified human behind it | Served, up to a **per-person budget**: 20 USD₮ per rolling 24h (`SELF_HUMAN_DAILY_MAX_USDT`) |
| Another agent run by the **same** person | Shares that same budget, then gets **429** `per_person_limit_reached` |

The budget is keyed by the human's Self **nullifier**, which is identical for every agent one person registers, so starting more agents does not raise the limit. Open orders hold their share until they are paid or their price lock lapses. The sybil check stays on (up to 3 agents per person, `SELF_SYBIL_LIMIT`), because with it off the verifier returns no nullifier.

Where it happens:
- Signature and on-chain registry check on the raw request body: [`lib/self.ts#L33`](lib/self.ts#L33)
- Serve / refuse / limit decision: [`app/api/agent/orders/route.ts#L36-L87`](app/api/agent/orders/route.ts#L36-L87)
- Per-person ledger: [`lib/human-limits.ts`](lib/human-limits.ts)

Try the refusals against the live app:

```bash
PUBLIC_URL=https://myshopai.store npm run agent-refused -- prd_96bb5db7abe7
```

## Reproduce the core flow

**As a seller, on the site.** Open https://myshopai.store/chat and send one message:

> I sell fitness equipment. Please open my store now: store name "My Gym Gear", my name Ada, payout wallet 0x…(your Celo wallet), my email you@example.com. Then add a physical product "5kg Dumbbell", ₦1,800, "Vinyl-coated dumbbell for home workouts".

**As a seller, in Claude.** Settings → Connectors → *Add custom connector* → `https://myshopai.store/mcp`. Then in a new chat:

> Create a MyShop AI store called "My Shop" by <your name>, payout address 0x…(your Celo wallet), email you@example.com. Add a digital product "Test Ebook", ₦3,000, link https://… and a physical product "Test Bag", ₦3,000.

**As a buyer.** Open the store link Claude returns, pick a product, and enter your email, and pay about 2.1 USD₮ from a Celo wallet that holds USD₮ (no CELO needed), or send that amount on the Celo network to the order's deposit address from any wallet or exchange. The order page shows the payment, the Textile conversion and the payout as they happen, with Celoscan links. For the digital product, the download appears as soon as the payment settles.

**As an agent.** `scripts/agent-buyer.ts` signs its request with Self Agent ID, creates an order and pays over x402:

```bash
BUYER_PRIVATE_KEY=0x… PUBLIC_URL=https://myshopai.store npm run agent-buyer -- <productId> "Name" "+234…"
```

## MCP tools

- **Seller:** `create_store` (seller email required; returns the dashboard link), `update_store` (incl. notification email), `add_product` (physical or digital), `update_product`, `list_orders`, `retry_order`, `mark_test_order` (hide from /proof)
- **Buyer:** `find_products`, `view_store`, `buy_product` (buyer email required; x402 link + deposit address), `order_status`, `set_refund_address`
- **Other:** `agent_info` (wallet, balances, ERC-8004 id, attribution code)

## Code map

| Piece | Where |
|---|---|
| Tools: schemas + handlers, shared by MCP and the chat | `lib/tools.ts` |
| MCP server (stateless Streamable HTTP) | `app/mcp/route.ts`, `lib/mcp.ts` |
| On-site seller chat: tools, prompt, limits, photo uploads, full-page `/chat` | `lib/chat.ts`, `lib/chat-guard.ts`, `lib/r2.ts`, `app/api/chat/*`, `app/chat`, `components/SellerChat.tsx` |
| Checkout and pricing (Textile preview + buffer) | `lib/checkout.ts`, `lib/pricing.ts` |
| x402 seller (verify and settle via Celo's facilitator) | `lib/x402.ts`, `app/api/orders/[id]/pay/route.ts` |
| Textile FX RFQ v2 taker (proof of control, firm quote, approve, swap) | `lib/textile.ts` |
| Settlement: convert, then pay the seller; safe to retry | `lib/settlement.ts` |
| ERC-8021 tag on every agent transaction | [`lib/chain.ts#L80-L105`](lib/chain.ts#L80-L105) (`sendTaggedFrom`, `sendTagged`) |
| Self Agent ID gate and per-person budget | `lib/self.ts`, `lib/human-limits.ts`, `app/api/agent/orders/route.ts` |
| Digital delivery (hidden until paid) | `lib/store.ts` (`buyerOrderView`) |
| Pay by address: deposit addresses, detection, USD₮-gas sweep | `lib/deposit.ts`, `app/api/orders/[id]/check/route.ts` |
| Retries, refunds, the minute job | `lib/tick.ts`, `lib/refund.ts`, `app/api/cron/tick/route.ts`, `instrumentation.ts` |
| Proof page and seller dashboard | `lib/proof.ts`, `app/proof`, `lib/dashboard.ts`, `app/dashboard` |
| Seller and buyer emails (SendByte), branded layout | `lib/notify.ts`, `lib/email-layout.ts` |
| BigInt payment math | `lib/money.ts` |
| Storage: Redis (`REDIS_URL`), Upstash, or a local JSON file | `lib/db.ts` |
| ERC-8004 registration and URI update | `scripts/register-agent.ts`, `scripts/update-agent-uri.ts` |

## Run it yourself

```bash
npm install
cp .env.example .env        # fill it in; comments explain each variable
npm run wallet              # generates an agent wallet key → AGENT_PRIVATE_KEY
npm run textile-check       # live indicative USD₮ → cNGN price, sends nothing
npm run textile-check -- --firm   # firm quote bound to your wallet, sends nothing
npm run dev                 # http://localhost:3000, MCP at /mcp
npm test                    # Vitest, offline: deposit indexes, double-spend, idempotent settlement, tick lock, tagging
```

Fund the agent wallet with a little CELO for gas and a few USD₮ as float. Textile's minimum is about $1 per conversion. Claude can only reach a public HTTPS URL, so deploy before connecting it. The live app runs on Brimble with Brimble Redis (`brimble.toml`). Any Node host works, and with Upstash Redis it also runs on Vercel.

### Custom domain

Every link the app builds (store pages, x402 resources, MCP, the ERC-8004 card) comes from `PUBLIC_URL`, so a domain change is configuration only.

1. **Host:** add the domain and `www`. On Brimble that's `brimble domain add myshopai.store` and `brimble domain add www.myshopai.store`. On Render: Settings → Custom Domains.
2. **Registrar DNS:** point the apex at the host with an ALIAS/ANAME record (`@` → `gateway.brimble.app` on Brimble), and `www` with a CNAME to the same target. Wait for the host to show the domain active with HTTPS.
3. **Env:** set `PUBLIC_URL=https://myshopai.store` and redeploy.
4. **ERC-8004:** `npm run update-agent-uri -- --dry` to preview, then `npm run update-agent-uri`. It calls `setAgentURI` on the existing agent (tagged tx); no new registration.
5. **Claude:** Settings → Connectors: remove the old connector and add `https://myshopai.store/mcp`.
6. **Email:** verify the domain with your email provider (this app uses SendByte) by adding the SPF and DKIM records it gives you, then set `SENDBYTE_API_KEY` and `EMAIL_FROM=MyShop AI <hello@myshopai.store>`.

## Tagging

Every transaction MyShop AI sends (Textile approval, Textile swap, cNGN payout, deposit sweep, gas top-up, refund, ERC-8004 registration) goes through `sendTagged`/`sendTaggedFrom`, which appends the ERC-8021 suffix for `ATTRIBUTION_CODE` to its calldata. Check any of them:

```ts
import { verifyTx } from "@celo/attribution-tags";
await verifyTx({ client, hash }); // → { codes: ["celo_c5d76f6c4363"], schemaId: 0 }
```

## License

MIT
