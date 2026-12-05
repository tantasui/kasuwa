import { config } from "@/lib/config";
import { formatNgn } from "@/lib/pricing";
import { listProducts, listStores } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function Home() {
  const stores = await listStores();
  const withCounts = await Promise.all(
    stores.map(async (s) => {
      const products = await listProducts(s);
      return { s, count: products.length, from: products.length ? Math.min(...products.map((p) => p.priceNgn)) : null };
    }),
  );

  return (
    <main className="wrap">
      <span className="pill">For small sellers · and for AI agents</span>
      <h1>Open a store in a chat. Get paid in naira.</h1>
      <p className="lead">
        Tell Claude what you sell. Kasuwa builds your store, prices it in naira, and takes payment from buyers
        anywhere in USD₮. You receive cNGN in your own wallet. AI agents can shop your store too.
      </p>

      <p className="small">
        <a href="/proof">See the proof →</a> every order, Textile FX conversion and naira payout on Celo mainnet.
      </p>

      <div className="card" style={{ marginTop: 20 }}>
        <strong>Connect Kasuwa to Claude</strong>
        <ol className="small" style={{ margin: "8px 0 0", paddingLeft: 18 }}>
          <li>
            In Claude, open Settings → Connectors → <em>Add custom connector</em>.
          </li>
          <li>
            Paste <code>{config.publicUrl}/mcp</code>
          </li>
          <li>Say: “Create a store for my business. I sell …”</li>
        </ol>
      </div>

      <h2>Stores</h2>
      {withCounts.length === 0 ? (
        <p className="muted">No stores yet. Create the first one from Claude.</p>
      ) : (
        <div className="grid">
          {withCounts.map(({ s, count, from }) => (
            <div className="card" key={s.slug}>
              <a href={`/s/${s.slug}`}>
                <strong>{s.name}</strong>
                <div className="muted small">{s.tagline || `by ${s.ownerName}`}</div>
                <div className="small" style={{ marginTop: 8 }}>
                  {count} item{count === 1 ? "" : "s"}
                  {from !== null ? ` · from ${formatNgn(from)}` : ""}
                </div>
              </a>
            </div>
          ))}
        </div>
      )}

      <h2>For agents</h2>
      <p className="small muted">
        MCP: <code>{config.publicUrl}/mcp</code> · Agent checkout (Self Agent ID): <code>POST {config.publicUrl}/api/agent/orders</code>{" "}
        · Pay: x402 v2 on Celo (USD₮)
      </p>
    </main>
  );
}
