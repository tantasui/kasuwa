"use client";

import { useCallback, useEffect, useState } from "react";
import { createWalletClient, custom, getAddress, formatUnits } from "viem";
import { celo } from "viem/chains";
import PayByAddress from "./PayByAddress";
import Stepper from "./Stepper";

const USDT = getAddress("0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e");

type OrderView = {
  id: string;
  status: string;
  productName: string;
  quantity: number;
  totalNgn: number;
  usdtAmount: string;
  expiresAt: string;
  payment?: { txHash?: string; method?: "x402" | "deposit" };
  conversion?: { swapTx?: string; usdtIn?: string; cngnOut?: string };
  payout?: { txHash: string; cngnAmount: string };
  error?: string;
  events: { at: string; msg: string }[];
  links: { payPage: string; x402: string };
  kind?: "physical" | "digital";
  delivery?: { url?: string; text?: string };
  deposit?: { address: string; received?: string };
  depositUri?: string;
  missingUsdt?: string;
  hasRefundAddress?: boolean;
  refunds?: { reason: string; amount: string; to?: string; txHash?: string }[];
};

/** Deposits are still accepted this long after the price lock (matches LATE_DEPOSIT_HOURS). */
const LATE_MS = 24 * 3_600_000;
const WATCHED = ["awaiting_payment", "underpaid", "expired"];
const FINAL = ["completed", "refunded"];

function RefundAddressForm({ orderId, onSaved }: { orderId: string; onSaved: (o: OrderView) => void }) {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/orders/${orderId}/refund-address`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not save the address.");
      onSaved(body);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} style={{ marginTop: 8 }}>
      <label className="small muted" htmlFor="refund-address">Your Celo wallet address (MiniPay, Valora…, not an exchange deposit address)</label>
      <input id="refund-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x…" required />
      <button className="btn" type="submit" disabled={busy} style={{ marginTop: 8 }}>
        {busy ? "Sending refund…" : "Send my refund here"}
      </button>
      {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
    </form>
  );
}

function DigitalDelivery({ delivery }: { delivery: { url?: string; text?: string } }) {
  return (
    <div className="card" style={{ marginTop: 12 }}>
      <strong>Your digital item</strong>
      {delivery.url && (
        <p style={{ marginTop: 8 }}>
          <a className="btn" href={delivery.url} target="_blank" rel="noopener noreferrer">
            Open your download
          </a>
        </p>
      )}
      {delivery.text && <pre style={{ whiteSpace: "pre-wrap", marginTop: 8 }}>{delivery.text}</pre>}
      <p className="small muted">Keep this page link: it is your receipt and your access.</p>
    </div>
  );
}

declare global {
  interface Window {
    ethereum?: { request(args: { method: string; params?: unknown[] }): Promise<any>; isMiniPay?: boolean };
  }
}

/** Buyer-facing status names. */
const STATUS_LABEL: Record<string, string> = {
  awaiting_payment: "awaiting payment",
  paid: "paid",
  converting: "processing",
  paying_seller: "processing",
  completed: "completed",
  needs_attention: "processing",
};

const tx = (h?: string) => (h ? `https://celoscan.io/tx/${h}` : undefined);
const ngn = (n: number) => `₦${n.toLocaleString("en-NG")}`;

async function ensureCelo() {
  const eth = window.ethereum!;
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xa4ec" }] });
  } catch (e: any) {
    if (e?.code === 4902) {
      await eth.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: "0xa4ec",
            chainName: "Celo",
            nativeCurrency: { name: "CELO", symbol: "CELO", decimals: 18 },
            rpcUrls: ["https://forno.celo.org"],
            blockExplorerUrls: ["https://celoscan.io"],
          },
        ],
      });
    }
  }
}

export default function OrderLive({
  initial,
  storeName,
  sellerName,
  backHref,
}: {
  backHref: string;
  initial: OrderView;
  storeName: string;
  sellerName: string;
}) {
  const [order, setOrder] = useState<OrderView>(initial);
  const [paying, setPaying] = useState(false);
  // Wallet in this browser, or send from an exchange/other app. No injected wallet → the address first.
  const [method, setMethod] = useState<"wallet" | "address">("wallet");
  useEffect(() => {
    if (!window.ethereum && initial.deposit) setMethod("address");
  }, [initial.deposit]);
  const [error, setError] = useState<string | null>(null);

  const depositOpen = !!order.deposit && Date.now() <= Date.parse(order.expiresAt) + LATE_MS;
  const watchingDeposit = depositOpen && WATCHED.includes(order.status);

  const refresh = useCallback(async () => {
    // While waiting for a deposit, ask the server to look at the deposit address.
    const url = watchingDeposit ? `/api/orders/${order.id}/check` : `/api/orders/${order.id}`;
    const res = await fetch(url, { cache: "no-store" });
    if (res.ok) setOrder(await res.json());
  }, [order.id, watchingDeposit]);

  useEffect(() => {
    if (FINAL.includes(order.status)) return;
    if (order.status === "expired" && !depositOpen) return;
    const t = setInterval(refresh, watchingDeposit ? 5000 : 3000);
    return () => clearInterval(t);
  }, [order.status, refresh, watchingDeposit, depositOpen]);

  async function pay() {
    setError(null);
    if (!window.ethereum) {
      setError("No wallet found. Open this page inside MiniPay or a browser with a Celo wallet (MetaMask, Valora).");
      return;
    }
    setPaying(true);
    try {
      const [{ x402Client, wrapFetchWithPayment }, { ExactEvmScheme }] = await Promise.all([
        import("@x402/fetch"),
        import("@x402/evm/exact/client"),
      ]);
      const [address] = (await window.ethereum.request({ method: "eth_requestAccounts" })) as `0x${string}`[];
      await ensureCelo();
      const wallet = createWalletClient({ account: address, chain: celo, transport: custom(window.ethereum) });
      const signer = {
        address: getAddress(address),
        signTypedData: (m: any) =>
          wallet.signTypedData({ account: address, domain: m.domain, types: m.types, primaryType: m.primaryType, message: m.message }),
      };
      const client = new x402Client();
      client.setSpendControls({
        allowedAssets: [{ network: "eip155:42220", asset: USDT, maxAmountPerPayment: order.usdtAmount }],
        maxAmountPerPayment: "$1000",
      } as any);
      client.register("eip155:42220", new ExactEvmScheme(signer as any, { rpcUrl: "https://forno.celo.org" }));
      const payFetch = wrapFetchWithPayment(fetch, client);
      const res = await payFetch(`/api/orders/${order.id}/pay`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? data.reason ?? `Payment failed (${res.status})`);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPaying(false);
    }
  }

  const usdt = formatUnits(BigInt(order.usdtAmount), 6);
  const s = order.status;
  const step = (doneWhen: string[], nowWhen: string[]) =>
    doneWhen.includes(s) ? "done" : nowWhen.includes(s) ? "now" : "";

  const stepAt = s === "completed" ? 3 : ["paid", "converting", "paying_seller", "needs_attention"].includes(s) ? 2 : 1;
  const head =
    s === "awaiting_payment" || s === "underpaid"
      ? { label: "You pay", amount: `${usdt} USD₮`, sub: `Price locked until ${new Date(order.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` }
      : s === "completed"
        ? { label: "Order complete", amount: ngn(order.totalNgn), sub: `Paid to ${sellerName} in naira` }
        : s === "refunded"
          ? { label: "Refunded", amount: `${usdt} USD₮`, sub: "Sent back to you" }
          : s === "refund_pending"
            ? { label: "Refund owed", amount: `${usdt} USD₮`, sub: "We need an address to send it to" }
            : s === "expired"
              ? { label: "Price lock ended", amount: `${usdt} USD₮`, sub: "Wallet payment is closed" }
              : { label: "Payment received", amount: `${usdt} USD₮`, sub: "Converting and paying the seller" };
  const warn = ["needs_attention", "underpaid", "refund_pending"].includes(s);

  return (
    <>
      <div className="checkout-top">
        <a href={backHref} className="back">
          ← {storeName || "Store"}
        </a>
        {!["refunded", "refund_pending"].includes(s) && <Stepper at={stepAt} />}
      </div>
    <div className={`checkout-grid${["awaiting_payment", "underpaid", "refund_pending"].includes(s) ? " pay-first" : ""}`}>
      <div>
        <div className="kicker">Order {order.id.replace(/^ord_/, "#")}</div>
        <h1 className="product-title">
          {order.quantity} × {order.productName}
        </h1>
        <p className="product-desc">
          {storeName} · {sellerName} receives <strong>{ngn(order.totalNgn)}</strong> in naira
        </p>

        <div className="receipt">
          <div className="receipt-head">
            <span>What happens to your money</span>
            <span className={`pill ${warn ? "warn" : ["expired", "refunded"].includes(s) ? "bad" : ""}`}>{STATUS_LABEL[s] ?? s.replace(/_/g, " ")}</span>
          </div>
          <ol className="receipt-steps">
            <li className={step(["paid", "converting", "paying_seller", "completed", "needs_attention"], ["awaiting_payment", "underpaid"])}>
              <span className="n" aria-hidden="true">1</span>
              <div>
                You pay {usdt} USD₮ {order.payment?.method === "deposit" ? "to the order’s address" : order.payment ? "with x402, no gas" : ""}
                {order.payment?.txHash && (
                  <a className="small" href={tx(order.payment.txHash)} target="_blank" rel="noreferrer">view payment</a>
                )}
              </div>
            </li>
            <li className={order.conversion?.swapTx ? "done" : step([], ["paid", "converting"])}>
              <span className="n" aria-hidden="true">2</span>
              <div>
                Converted to naira on Textile FX
              </div>
            </li>
            <li className={order.payout ? "done final" : `final ${step([], ["paying_seller"])}`}>
              <span className="n" aria-hidden="true">3</span>
              <div>
                Completed
              </div>
            </li>
          </ol>
        </div>
        {s === "completed" && (
          <p className="small muted" style={{ marginTop: 12 }}>
            Selling on MyShop AI? Your naira arrives in your wallet as cNGN.{" "}
            <a href="/cashout">Cash it out to your bank →</a>
          </p>
        )}
        {order.error && s === "needs_attention" && (
          <div className="err">
            Your payment is safe. The currency conversion didn’t go through on the first try, so MyShop AI is retrying it
            automatically over the next hour. If it still can’t complete, your USD₮ is refunded to you in full.
          </div>
        )}
      </div>

      <aside className="pay-card" aria-label="Payment">
        <div className="pay-head">
          <span className="label">{head.label}</span>
          <span className="amount">{head.amount}</span>
          <span className="sub">{head.sub}</span>
        </div>
        <div className="pay-body">
        {s === "awaiting_payment" ? (
          <>
            <h2 className="pay-title">How are you paying?</h2>
            {order.deposit && (
              <div className="method" role="group" aria-label="How are you paying?">
                <button type="button" aria-pressed={method === "wallet"} onClick={() => setMethod("wallet")}>
                  Browser wallet
                </button>
                <button type="button" aria-pressed={method === "address"} onClick={() => setMethod("address")}>
                  Exchange or app
                </button>
              </div>
            )}
            {method === "wallet" || !order.deposit ? (
              <div>
                <button className="btn pill-btn yellow pay-cta" onClick={pay} disabled={paying}>
                  {paying ? "Confirm in your wallet…" : `Pay ${usdt} USD₮`}
                </button>
                <p className="small muted" style={{ margin: "8px 0 0" }}>
                  MiniPay, Valora, MetaMask or Rabby. You sign once; no gas needed.
                </p>
                {error && <div className="err">{error}</div>}
              </div>
            ) : (
              <PayByAddress address={order.deposit.address} amount={usdt} uri={order.depositUri} />
            )}
            <details className="more">
              <summary>Paying from an AI agent?</summary>
              <p className="small muted">
                POST to <code>{order.links.x402}</code> with any x402 v2 client.
              </p>
            </details>
          </>
        ) : s === "underpaid" && order.deposit ? (
          <PayByAddress
            address={order.deposit.address}
            amount={usdt}
            uri={order.depositUri}
            missing={order.missingUsdt ? formatUnits(BigInt(order.missingUsdt), 6) : undefined}
          />
        ) : s === "expired" && depositOpen && order.deposit ? (
          <>
            <p className="small">
              The price lock ran out, so wallet payment is closed. You can still send USD₮ to this order’s address until{" "}
              {new Date(Date.parse(order.expiresAt) + LATE_MS).toLocaleString()}; we check it against the current rate.
            </p>
            <PayByAddress address={order.deposit.address} amount={usdt} uri={order.depositUri} />
          </>
        ) : s === "refund_pending" ? (
          <>
            <strong>Refund needed</strong>
            <p className="small">
              We could not complete this order and owe you a refund, but we have no safe address to send it to. Enter a
              Celo wallet address below, or ask Claude to set a refund address for order <code>{order.id}</code>.
            </p>
            {order.hasRefundAddress ? (
              <p className="small muted">Refund address saved; sending now. This page updates by itself.</p>
            ) : (
              <RefundAddressForm orderId={order.id} onSaved={setOrder} />
            )}
          </>
        ) : s === "refunded" ? (
          <>
            <strong>Refunded</strong>
            {(order.refunds ?? []).map((r, i) => (
              <p className="small" key={i}>
                {formatUnits(BigInt(r.amount), 6)} USD₮ returned{r.txHash && <> · <a href={tx(r.txHash)} target="_blank">view refund</a></>}
              </p>
            ))}
          </>
        ) : s === "completed" ? (
          <>
            <h2 className="pay-title">Thank you!</h2>
            <p className="small" style={{ marginTop: 0 }}>
              {order.kind === "digital"
                ? "The seller has been paid in naira."
                : "The seller has been paid in naira. They’ll contact you to deliver."}
            </p>
            {order.delivery && <DigitalDelivery delivery={order.delivery} />}
          </>
        ) : s === "expired" ? (
          <p>This price lock expired. Go back to the store to start again.</p>
        ) : (
          <>
            <h2 className="pay-title">Payment received</h2>
            <p className="small muted" style={{ marginTop: 0 }}>The agent is converting and paying the seller. This page updates by itself.</p>
            {order.delivery && <DigitalDelivery delivery={order.delivery} />}
          </>
        )}
        <details className="more">
          <summary>Timeline</summary>
          <ul className="small" style={{ paddingLeft: 18 }}>
            {order.events.map((e, i) => (
              <li key={i}>
                <span className="muted">{new Date(e.at).toLocaleTimeString()}</span> {e.msg}
              </li>
            ))}
          </ul>
        </details>
        </div>
      </aside>
    </div>
    </>
  );
}
