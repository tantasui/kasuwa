"use client";

import { useCallback, useEffect, useState } from "react";
import { createWalletClient, custom, getAddress, formatUnits } from "viem";
import { celo } from "viem/chains";

const USDT = getAddress("0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e");

type OrderView = {
  id: string;
  status: string;
  productName: string;
  quantity: number;
  totalNgn: number;
  usdtAmount: string;
  expiresAt: string;
  payment?: { txHash?: string };
  conversion?: { swapTx?: string; usdtIn?: string; cngnOut?: string };
  payout?: { txHash: string; cngnAmount: string };
  error?: string;
  events: { at: string; msg: string }[];
  links: { payPage: string; x402: string };
  kind?: "physical" | "digital";
  delivery?: { url?: string; text?: string };
};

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
}: {
  initial: OrderView;
  storeName: string;
  sellerName: string;
}) {
  const [order, setOrder] = useState<OrderView>(initial);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/orders/${order.id}`, { cache: "no-store" });
    if (res.ok) setOrder(await res.json());
  }, [order.id]);

  useEffect(() => {
    if (["completed", "expired"].includes(order.status)) return;
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [order.status, refresh]);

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

  return (
    <div className="row" style={{ marginTop: 12 }}>
      <div>
        <span className={`pill ${s === "needs_attention" ? "warn" : s === "expired" ? "bad" : ""}`}>{s.replace(/_/g, " ")}</span>
        <h1 style={{ fontSize: 30 }}>
          {order.quantity} × {order.productName}
        </h1>
        <p className="muted">
          {storeName} · {sellerName} receives <strong>{ngn(order.totalNgn)}</strong> in cNGN
        </p>

        <ul className="steps card">
          <li>
            <span className={`dot ${step(["paid", "converting", "paying_seller", "completed", "needs_attention"], ["awaiting_payment"])}`}>1</span>
            <div>
              Buyer pays {usdt} USD₮ (x402, gasless)
              {order.payment?.txHash && (
                <div className="small">
                  <a href={tx(order.payment.txHash)} target="_blank">view payment</a>
                </div>
              )}
            </div>
          </li>
          <li>
            <span className={`dot ${order.conversion?.swapTx ? "done" : step([], ["paid", "converting"])}`}>2</span>
            <div>
              Agent converts USD₮ → cNGN on Textile FX
              {order.conversion?.swapTx && (
                <div className="small">
                  {order.conversion.usdtIn} USD₮ → {ngn(Number(order.conversion.cngnOut))} ·{" "}
                  <a href={tx(order.conversion.swapTx)} target="_blank">view conversion</a>
                </div>
              )}
            </div>
          </li>
          <li>
            <span className={`dot ${order.payout ? "done" : step([], ["paying_seller"])}`}>3</span>
            <div>
              Seller paid in naira
              {order.payout && (
                <div className="small">
                  {ngn(Number(order.payout.cngnAmount))} cNGN ·{" "}
                  <a href={tx(order.payout.txHash)} target="_blank">view payout</a>
                </div>
              )}
            </div>
          </li>
        </ul>
        {order.error && <div className="err">The agent hit a snag: {order.error} (it can be retried by the seller)</div>}
      </div>

      <div className="card">
        {s === "awaiting_payment" ? (
          <>
            <div className="muted small">Total</div>
            <div className="price" style={{ fontSize: 28 }}>{usdt} USD₮</div>
            <div className="small muted">Price locked until {new Date(order.expiresAt).toLocaleTimeString()}</div>
            <div style={{ marginTop: 16 }}>
              <button className="btn" onClick={pay} disabled={paying}>
                {paying ? "Confirm in your wallet…" : `Pay ${usdt} USD₮`}
              </button>
            </div>
            {error && <div className="err">{error}</div>}
            <p className="small muted" style={{ marginTop: 14 }}>
              Paying from an AI agent? POST to <code>{order.links.x402}</code> with any x402 v2 client.
            </p>
          </>
        ) : s === "completed" ? (
          <>
            <strong>Done ✓</strong>
            <p className="small">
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
            <strong>Payment received</strong>
            <p className="small muted">The agent is converting and paying the seller. This page updates by itself.</p>
            {order.delivery && <DigitalDelivery delivery={order.delivery} />}
          </>
        )}
        <details style={{ marginTop: 12 }}>
          <summary className="small">Timeline</summary>
          <ul className="small" style={{ paddingLeft: 18 }}>
            {order.events.map((e, i) => (
              <li key={i}>
                <span className="muted">{new Date(e.at).toLocaleTimeString()}</span> {e.msg}
              </li>
            ))}
          </ul>
        </details>
      </div>
    </div>
  );
}
