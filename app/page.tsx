import { config } from "@/lib/config";
import { formatNgn } from "@/lib/pricing";
import { getProof } from "@/lib/proof";
import { listProducts, listStores } from "@/lib/store";
import CopyText from "@/components/CopyText";

export const dynamic = "force-dynamic";

export default async function Home() {
  const stores = await listStores();
  const withCounts = await Promise.all(
    stores.map(async (s) => {
      const products = await listProducts(s);
      return { s, count: products.length, from: products.length ? Math.min(...products.map((p) => p.priceNgn)) : null };
    }),
  );
  const proof = await getProof().catch(() => null);
  // The newest real order that went all the way to the seller's wallet.
  const real = proof?.recent.find((o) => o.status === "completed" && o.txs.some((t) => t.kind === "payout"));
  const link = (kind: string) => real?.txs.find((t) => t.kind === kind)?.url;
  const host = config.publicUrl.replace(/^https?:\/\//, "");
  const usdt = real?.usdt ?? "2.1";
  const naira = formatNgn(real?.naira ?? 3000);

  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <span className="hero-badge">Live on Celo · sellers paid in naira</span>
        <h1 id="hero-title">
          <span className="line">Open a store in a chat.</span> <span className="line">Get paid in <em>naira</em>.</span>
        </h1>
        <p className="hero-lead">
          Tell Claude what you sell. MyShop AI builds your store, takes USD₮ from buyers anywhere, from any wallet or
          exchange, and pays your own wallet the naira price seconds later.
        </p>
        <div className="hero-actions">
          <a className="btn pill-btn yellow" href="#start">
            Open your store
          </a>
          <a className="btn pill-btn outline" href="/proof">
            See real payments
          </a>
        </div>
      </section>

      <div className="showcase">
        <div className="showcase-frame">
          <div className="showcase-grid">
            <figure className="panel chat" style={{ margin: 0 }} aria-label="Example: opening a store in Claude">
              <div className="panel-head">
                <span>Claude, with MyShop AI connected</span>
                <span>Example</span>
              </div>
              <p className="msg me">Make me a store for my ankara totes, ₦3,000 each. Pay me at 0x1321…9AF4.</p>
              <p className="msg them">
                <span className="who">MyShop AI</span>
                Done. Your store is live at <code>{host}/s/your-store</code>. Share it on WhatsApp or Instagram. Every
                tote lands in your wallet as ₦3,000.
              </p>
              <p className="msg me">Someone in London just bought one!</p>
            </figure>

            <div className="panel order">
              <div className="panel-head">
                <span>{real ? `${real.item} · ${real.store}` : "1 × Ankara Tote"}</span>
                <span>{real ? "Real order" : "Example"}</span>
              </div>
              <div className="small muted">Buyer paid</div>
              <div className="order-amount">{usdt} USD₮</div>
              <ul className="track">
                <li>
                  <span className="tick" aria-hidden="true">✓</span>
                  <span>Paid on Celo</span>
                  {link("payment") ? <a className="small" href={link("payment")} target="_blank" rel="noreferrer">receipt</a> : <span />}
                </li>
                <li>
                  <span className="tick" aria-hidden="true">✓</span>
                  <span>Converted on Textile FX</span>
                  {link("swap") ? <a className="small" href={link("swap")} target="_blank" rel="noreferrer">receipt</a> : <span />}
                </li>
                <li className="final">
                  <span className="tick" aria-hidden="true">✓</span>
                  <span>Seller received</span>
                  <span className="v">{naira}</span>
                </li>
              </ul>
              {link("payout") && (
                <a className="small" href={link("payout")} target="_blank" rel="noreferrer" style={{ display: "inline-block", marginTop: 10 }}>
                  See the payout on Celoscan
                </a>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="story">
        <div className="story-row">
          <div>
            <h2>Your store opens in a chat.</h2>
            <p>
              Tell Claude your shop name, what you sell and your prices in naira. MyShop AI builds the page, sets the prices and
              gives you one link to share on WhatsApp, Instagram or TikTok.
            </p>
          </div>
          <div className="story-art" aria-hidden="true">
            <div className="art-card">
              <strong style={{ fontSize: 18, color: "var(--green)" }}>Ada’s Ankara Studio</strong>
              <div className="small muted" style={{ marginBottom: 8 }}>Handmade in Yaba, Lagos</div>
              <div className="row2"><span>Ankara tote</span><strong>₦3,000</strong></div>
              <div className="row2"><span>Wax-print bucket hat</span><strong>₦4,500</strong></div>
              <div className="row2"><span>Jollof recipe e-book</span><strong>₦2,000</strong></div>
            </div>
          </div>
        </div>

        <div className="story-row">
          <div>
            <h2>Buyers pay from anywhere.</h2>
            <p>
              Your cousin in London pays with MiniPay or any Celo wallet, no gas needed, or sends USD₮ straight from Binance
              or Bybit to the order’s own address. AI agents can buy too.
            </p>
          </div>
          <div className="story-art" aria-hidden="true">
            <div className="art-card">
              <div className="small muted">Send exactly</div>
              <div className="big">{usdt} USD₮</div>
              <div className="small muted" style={{ marginTop: 8 }}>To this order’s address</div>
              <code style={{ fontSize: 13 }}>0x71a9…077C</code>
              <span className="warn">Send USD₮ on the Celo network only.</span>
            </div>
          </div>
        </div>

        <div className="story-row">
          <div>
            <h2>You get naira, seconds later.</h2>
            <p>
              The MyShop AI agent converts the payment on Textile FX and sends exactly your price in cNGN to your own wallet. No
              bank abroad, no middleman, and every step is a public receipt.
            </p>
          </div>
          <div className="story-art" aria-hidden="true">
            <div className="art-card">
              <div className="small muted">Paid to your wallet</div>
              <div className="big">{naira}</div>
              <div className="row2" style={{ borderTop: "1px solid var(--line)", marginTop: 8 }}>
                <span className="muted">Buyer paid</span>
                <strong>{usdt} USD₮</strong>
              </div>
              <div className="row2">
                <span className="muted">Converted on</span>
                <strong>Textile FX</strong>
              </div>
            </div>
          </div>
        </div>
      </div>

      <main className="wrap" style={{ paddingTop: 0 }}>
        <section className="cta" id="start" aria-labelledby="start-title">
          <h2 id="start-title">
            Open your store <span>in three messages.</span>
          </h2>
          <ol>
            <li>
              In Claude, open <strong>Settings → Connectors → Add custom connector</strong>.
            </li>
            <li>
              Paste this address:
              <div style={{ margin: "8px 0 4px" }}>
                <CopyText text={`${config.publicUrl}/mcp`} />
              </div>
            </li>
            <li>
              Say: <strong>“Create a store for my business. I sell… Pay me at 0x…”</strong> A MiniPay address works.
            </li>
          </ol>
        </section>

        <section className="section" aria-labelledby="stores-title">
          <div className="section-head">
            <div>
              <h2 id="stores-title">Shop the stores</h2>
              <p className="lede">Every store here was opened in a chat. Pay in USD₮; the seller receives naira.</p>
            </div>
            <a className="small" href="/proof">See completed orders</a>
          </div>
          {withCounts.length === 0 ? (
            <p className="lede">No stores yet. Open the first one from Claude.</p>
          ) : (
            <ul className="store-grid">
              {withCounts.map(({ s, count, from }) => (
                <li key={s.slug}>
                  <a href={`/s/${s.slug}`}>
                    <span className="name">{s.name}</span>
                    <span className="meta">{s.tagline || `by ${s.ownerName}`}</span>
                    <span className="foot">
                      <span className="from">{from !== null ? `from ${formatNgn(from)}` : "No items yet"}</span>
                      <span className="meta">
                        {count} item{count === 1 ? "" : "s"} · Visit →
                      </span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="section agents" aria-labelledby="agents-title">
          <div>
            <h2 id="agents-title">For AI agents</h2>
            <p className="lede">
              Agents can browse and buy here too. Agents verified with Self Agent ID are served; unverified ones are
              refused.
            </p>
          </div>
          <dl className="endpoints">
            <div>
              <dt>Browse and buy over MCP</dt>
              <dd><code>{config.publicUrl}/mcp</code></dd>
            </div>
            <div>
              <dt>Check out over HTTP, pay with x402</dt>
              <dd><code>POST {config.publicUrl}/api/agent/orders</code></dd>
            </div>
          </dl>
        </section>
      </main>
    </>
  );
}
