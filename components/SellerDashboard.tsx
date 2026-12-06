"use client";

import { useCallback, useEffect, useState } from "react";
import type { DashboardData } from "@/lib/dashboard";

const ngn = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const KEY = (slug: string) => `kasuwa:dash:${slug}`;

/** Take the token from #token= (or a legacy ?token=), keep it in this tab only, and clean the address bar. */
function readToken(slug: string): string | null {
  const hash = new URLSearchParams(window.location.hash.slice(1)).get("token");
  const query = new URLSearchParams(window.location.search).get("token");
  const token = hash ?? query;
  if (token) {
    sessionStorage.setItem(KEY(slug), token);
    window.history.replaceState(null, "", window.location.pathname);
    return token;
  }
  return sessionStorage.getItem(KEY(slug));
}

export default function SellerDashboard({ slug }: { slug: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setToken(readToken(slug));
    setReady(true);
  }, [slug]);

  const load = useCallback(async () => {
    if (!token) return;
    const res = await fetch(`/api/dashboard/${slug}`, { method: "POST", headers: { "x-admin-token": token }, cache: "no-store" });
    const body = await res.json();
    if (!res.ok) {
      setError(body.error ?? "Could not load the dashboard.");
      setData(null);
      return;
    }
    setError(null);
    setData(body);
  }, [slug, token]);

  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);

  async function retry(orderId: string) {
    if (!token) return;
    setBusy(orderId);
    try {
      const res = await fetch(`/api/dashboard/${slug}/retry`, {
        method: "POST",
        headers: { "x-admin-token": token, "content-type": "application/json" },
        body: JSON.stringify({ orderId }),
      });
      const body = await res.json();
      if (!res.ok) setError(body.error ?? "Retry failed.");
      await load();
    } finally {
      setBusy(null);
    }
  }

  if (!ready) return null;
  if (!token) {
    return (
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          const v = new FormData(e.currentTarget).get("token")?.toString().trim();
          if (v) {
            sessionStorage.setItem(KEY(slug), v);
            setToken(v);
          }
        }}
      >
        <strong>Seller dashboard</strong>
        <p className="small muted">Paste the admin token MyShop AI gave you when the store was created.</p>
        <input name="token" type="password" placeholder="Admin token" autoComplete="off" required />
        <button className="btn" type="submit" style={{ marginTop: 8 }}>Open dashboard</button>
      </form>
    );
  }
  if (error && !data) {
    return (
      <div className="card">
        <div className="err">{error}</div>
        <button
          className="btn secondary"
          style={{ marginTop: 8 }}
          onClick={() => {
            sessionStorage.removeItem(KEY(slug));
            setToken(null);
            setError(null);
          }}
        >
          Use a different token
        </button>
      </div>
    );
  }
  if (!data) return <p className="muted">Loading…</p>;

  const c = data.counts;
  return (
    <>
      <span className="pill">Seller dashboard</span>
      <h1>{data.store.name}</h1>
      <p className="small muted">
        Payouts go to <code>{data.store.payoutAddress}</code> · <a href={`/s/${data.store.slug}`}>view store</a>
      </p>
      <p className="small muted">
        {data.store.sellerEmail
          ? `Order, payout and refund emails go to ${data.store.sellerEmail}.`
          : "No email set. Ask Claude to “update my store’s seller email” to get notified of orders."}
      </p>

      <div className="grid" style={{ marginTop: 16 }}>
        <div className="card">
          <div className="small muted">Naira earned</div>
          <div className="price">{ngn(data.nairaEarned)}</div>
          <div className="small muted">{data.cngnReceived.toLocaleString("en-NG")} cNGN received</div>
          <a className="btn pill-btn green small" style={{ marginTop: 10 }} href={`/cashout?store=${data.store.slug}`}>
            Cash out to bank →
          </a>
        </div>
        <div className="card">
          <div className="small muted">Orders</div>
          <div className="price">{c.completed} completed</div>
          <div className="small muted">
            {c.inProgress} in progress · {c.waiting} waiting for payment · {c.needsAttention} need attention · {c.refunded} refunded
          </div>
        </div>
      </div>

      {error && <div className="err" style={{ marginTop: 12 }}>{error}</div>}

      {data.cashouts.length > 0 && (
        <>
          <h2>Bank cash-outs</h2>
          <ul className="cashout-history" style={{ listStyle: "none", padding: 0 }}>
            {data.cashouts.map((co) => (
              <li key={co.id}>
                <a href={`/cashout?id=${co.id}`}>
                  {ngn(co.receiveNgn)} → {co.bank.name} ··{co.bank.accountLast4}
                </a>
                <span className="small muted">
                  {co.statusLabel}
                  {co.paymentReference ? ` · bank receipt ${co.paymentReference}` : ""} · {new Date(co.createdAt).toLocaleString()}
                  {co.depositTxUrl && (
                    <>
                      {" · "}
                      <a href={co.depositTxUrl} target="_blank" rel="noreferrer">Celo tx</a>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2>Orders</h2>
      {data.orders.length === 0 ? (
        <p className="muted">No orders yet. Share your store link to get the first one.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="proof">
            <thead>
              <tr>
                <th>Order</th>
                <th>Item</th>
                <th>Deliver to</th>
                <th>Status</th>
                <th>Receipts</th>
              </tr>
            </thead>
            <tbody>
              {data.orders.map((o) => (
                <tr key={o.id}>
                  <td>
                    <a href={`/orders/${o.id}`}>
                      <code>{o.id}</code>
                    </a>
                    <div className="small muted">{new Date(o.createdAt).toLocaleString()}</div>
                    {o.test && <span className="pill warn">test</span>}
                  </td>
                  <td>
                    {o.item}
                    <div className="small muted">{ngn(o.naira)}</div>
                  </td>
                  <td>
                    {o.kind === "digital" ? (
                      <span className="small muted">Digital: sent automatically</span>
                    ) : (
                      <>
                        <strong>{o.buyer.name}</strong>
                        <div className="small">{o.buyer.contact}</div>
                        {o.buyer.address && <div className="small">{o.buyer.address}</div>}
                      </>
                    )}
                    {o.buyer.note && <div className="small muted">Note: {o.buyer.note}</div>}
                  </td>
                  <td>
                    <span className={`pill ${["needs_attention", "underpaid", "refund_pending"].includes(o.status) ? "warn" : ["expired", "refunded"].includes(o.status) ? "bad" : ""}`}>
                      {o.status.replace(/_/g, " ")}
                    </span>
                    {o.error && <div className="small muted" style={{ maxWidth: 220 }}>{o.error}</div>}
                    {o.canRetry && (
                      <button className="btn secondary" style={{ marginTop: 6, padding: "4px 10px", fontSize: 13, width: "auto" }} disabled={busy === o.id} onClick={() => retry(o.id)}>
                        {busy === o.id ? "Retrying…" : "Retry"}
                      </button>
                    )}
                  </td>
                  <td className="small">
                    {o.links.payment && <div><a href={o.links.payment} target="_blank" rel="noreferrer">payment</a></div>}
                    {o.links.swap && <div><a href={o.links.swap} target="_blank" rel="noreferrer">conversion</a></div>}
                    {o.links.payout && (
                      <div>
                        <a href={o.links.payout} target="_blank" rel="noreferrer">payout</a>
                        {o.cngnPaid !== undefined && ` · ${o.cngnPaid.toLocaleString("en-NG")} cNGN`}
                      </div>
                    )}
                    {o.links.refunds.map((r) => <div key={r}><a href={r} target="_blank" rel="noreferrer">refund</a></div>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
