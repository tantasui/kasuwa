import type { Metadata } from "next";
import { getProof, type ProofTx } from "@/lib/proof";
import { formatNgn } from "@/lib/pricing";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Proof · MyShop AI",
  description: "Every MyShop AI order on Celo mainnet: payments, Textile FX conversions and naira payouts, with attribution tags.",
};

function Tx({ t }: { t: ProofTx }) {
  return (
    <a href={t.url} target="_blank" rel="noreferrer" className="small" style={{ marginRight: 10, whiteSpace: "nowrap" }}>
      {t.kind}
      {t.tagged === true ? " · tagged ✓" : ""}
    </a>
  );
}

export default async function ProofPage() {
  const p = await getProof();
  const t = p.totals;
  const stats: [string, string][] = [
    ["Paid to sellers", formatNgn(t.nairaPaid)],
    ["Completed orders", String(t.completedOrders)],
    ["Textile FX conversions", String(t.textileConversions)],
    ["Distinct buyers", String(t.distinctBuyers)],
    ["Distinct sellers", String(t.distinctSellers)],
  ];
  return (
    <main className="wrap">
      <span className="pill">Celo mainnet · live data</span>
      <h1>Proof</h1>
      <p className="lead">
        Every order below was paid in USD₮ on Celo, converted to cNGN on Textile FX and paid out to the seller by the MyShop AI
        agent. Each agent transaction carries the ERC-8021 attribution tag <code>{p.agent.attributionCode}</code>.
      </p>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="small muted">Agent wallet (x402 payTo)</div>
        <a href={p.agent.walletUrl} target="_blank" rel="noreferrer">
          <code>{p.agent.wallet}</code>
        </a>
        <div className="small muted" style={{ marginTop: 10 }}>ERC-8004 agent</div>
        {p.agent.erc8004Url ? (
          <a href={p.agent.erc8004Url} target="_blank" rel="noreferrer">
            #{p.agent.erc8004AgentId} on 8004scan
          </a>
        ) : (
          <span>{p.agent.erc8004AgentId}</span>
        )}
        <div className="small muted" style={{ marginTop: 10 }}>Attribution code</div>
        <code>{p.agent.attributionCode}</code>
      </div>

      <div className="grid" style={{ marginTop: 16 }}>
        {stats.map(([label, value]) => (
          <div className="card" key={label}>
            <div className="small muted">{label}</div>
            <div className="price">{value}</div>
          </div>
        ))}
      </div>

      <h2>Recent orders</h2>
      {p.recent.length === 0 ? (
        <p className="muted">No orders yet.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="proof">
            <thead>
              <tr>
                <th>Order</th>
                <th>Store</th>
                <th>Item</th>
                <th>Naira</th>
                <th>Status</th>
                <th>Onchain</th>
              </tr>
            </thead>
            <tbody>
              {p.recent.map((o) => (
                <tr key={o.id}>
                  <td>
                    <code>{o.id}</code>
                    <div className="small muted">{new Date(o.at).toISOString().slice(0, 16).replace("T", " ")} UTC</div>
                  </td>
                  <td>{o.store}</td>
                  <td>{o.item}</td>
                  <td>{formatNgn(o.naira)}</td>
                  <td>
                    {o.status.replace(/_/g, " ")}
                    {o.paidWith && <div className="small muted">{o.paidWith === "deposit" ? "pay by address" : "x402"}</div>}
                  </td>
                  <td>
                    {o.txs.map((tx) => (
                      <Tx t={tx} key={tx.hash + tx.kind} />
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h2>Cashed out to Nigerian banks</h2>
      <p className="muted">
        Sellers send cNGN from their own wallet to Paycrest and receive naira in their bank account. Each transfer is built by MyShop AI
        and carries the attribution tag.
      </p>
      <div className="grid">
        <div className="card">
          <div className="small muted">Naira paid to banks</div>
          <div className="price">{formatNgn(p.cashouts.nairaTotal)}</div>
        </div>
        <div className="card">
          <div className="small muted">Bank cash-outs</div>
          <div className="price">{p.cashouts.count}</div>
        </div>
      </div>
      {p.cashouts.recent.length > 0 && (
        <div style={{ overflowX: "auto", marginTop: 12 }}>
          <table className="proof">
            <thead>
              <tr>
                <th>Cash-out</th>
                <th>Bank</th>
                <th>Naira</th>
                <th>Onchain</th>
              </tr>
            </thead>
            <tbody>
              {p.cashouts.recent.map((c) => (
                <tr key={c.id}>
                  <td>
                    <code>{c.id}</code>
                    <div className="small muted">{new Date(c.at).toISOString().slice(0, 16).replace("T", " ")} UTC</div>
                  </td>
                  <td>{c.bank}</td>
                  <td>{formatNgn(c.naira)}</td>
                  <td>{c.tx && <Tx t={c.tx} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="small muted" style={{ marginTop: 16 }}>
        JSON: <a href="/api/proof">/api/proof</a> · updated {new Date(p.generatedAt).toISOString().slice(11, 19)} UTC, refreshed every
        minute. The payment transaction is sent by the x402 facilitator (or the buyer, for pay by address), so it carries their tags,
        not ours.
      </p>
    </main>
  );
}
