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

  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-frame">
          <div>
            <p className="hero-kicker">For sellers on WhatsApp and Instagram, and their customers abroad</p>
            <h1 id="hero-title">
              Open a store in a chat. <em>Get paid in naira.</em>
            </h1>
            <p className="hero-lead">
              Tell Claude what you sell. Kasuwa builds the store, takes USD₮ from buyers anywhere, from any wallet or
              exchange, and pays your own wallet the naira price seconds later.
            </p>
            <div className="hero-actions">
              <a className="btn gold" href="#start">
                Open a store with Claude
              </a>
              <a className="btn ghost" href="/proof">
                See real payments on Celo
              </a>
            </div>
          </div>

          <figure className="chat" aria-label="Example: opening a store in Claude" style={{ margin: 0 }}>
            <div className="chat-head">
              <span>Claude · Kasuwa connector</span>
              <span>Example</span>
            </div>
            <p className="msg me">Make me a store for my ankara totes, ₦15,000 each. Pay me at 0x1321…9AF4.</p>
            <p className="msg them">
              <span className="who">Kasuwa</span>
              Done. Ada’s Ankara Studio is live at <code>{host}/s/ada-s-ankara-studio</code>. Share it anywhere: buyers pay
              in USD₮ and every tote lands in your wallet as ₦15,000 in cNGN.
            </p>
            <figcaption className="chat-event">
              <span>
                <strong>New order</strong> · Ankara Tote, paid
              </span>
              <span>₦15,000 to Ada</span>
            </figcaption>
          </figure>
        </div>
      </section>

      <main className="wrap" style={{ paddingTop: 0 }}>
        <section className="section" id="start" aria-labelledby="start-title">
          <h2 id="start-title">Open your store in three steps</h2>
          <p className="muted">You need Claude and a Celo wallet for the naira, MiniPay works. No website, no bank account abroad.</p>
          <ol className="numbered">
            <li>
              <strong>Add Kasuwa to Claude</strong>
              <span className="muted">Settings → Connectors → Add custom connector.</span>
            </li>
            <li>
              <strong>Paste this address</strong>
              <CopyText text={`${config.publicUrl}/mcp`} />
            </li>
            <li>
              <strong>Say what you sell</strong>
              <span className="muted">“Create a store for my business. I sell… Pay me at 0x…”. Claude sends you the link.</span>
            </li>
          </ol>
        </section>

        {real && (
          <section className="section" aria-labelledby="real-title">
            <h2 id="real-title">A real order, start to finish</h2>
            <p className="muted">
              {real.item} from {real.store}, paid on Celo mainnet. Every step is a public transaction.
            </p>
            <div className="receipt">
              <div>
                <div className="label">Buyer paid</div>
                <div className="value">{real.usdt ? `${real.usdt} USD₮` : "USD₮"}</div>
                {link("payment") && <a className="small" href={link("payment")} target="_blank" rel="noreferrer">View payment</a>}
              </div>
              <div>
                <div className="label">Converted on Textile FX</div>
                <div className="value">USD₮ → cNGN</div>
                {link("swap") && <a className="small" href={link("swap")} target="_blank" rel="noreferrer">View conversion</a>}
              </div>
              <div>
                <div className="label">Seller received</div>
                <div className="value">{formatNgn(real.naira)}</div>
                {link("payout") && <a className="small" href={link("payout")} target="_blank" rel="noreferrer">View payout</a>}
              </div>
            </div>
          </section>
        )}

        <section className="section" aria-labelledby="stores-title">
          <h2 id="stores-title">Shop the stores</h2>
          {withCounts.length === 0 ? (
            <p className="muted">No stores yet. Open the first one from Claude.</p>
          ) : (
            <ul className="store-list">
              {withCounts.map(({ s, count, from }) => (
                <li key={s.slug}>
                  <a href={`/s/${s.slug}`}>
                    <span className="name">{s.name}</span>
                    <span className="from">{from !== null ? `from ${formatNgn(from)}` : ""}</span>
                    <span className="meta">{s.tagline || `by ${s.ownerName}`}</span>
                    <span className="meta" style={{ textAlign: "right" }}>
                      {count} item{count === 1 ? "" : "s"}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="section" aria-labelledby="agents-title">
          <h2 id="agents-title">For AI agents</h2>
          <p className="muted">
            Agents can find products and buy over MCP at <code>{config.publicUrl}/mcp</code>, or check out at{" "}
            <code>POST {config.publicUrl}/api/agent/orders</code> and pay with x402 in USD₮. Agents verified with Self
            Agent ID are served; unverified ones are refused.
          </p>
        </section>
      </main>
    </>
  );
}
