"use client";

import { useEffect, useState } from "react";

/**
 * Pay from any wallet or exchange: send USD₮ on Celo to this order's own address.
 * The order page polls /api/orders/[id]/check and moves on by itself once it lands.
 */
export default function PayByAddress({
  address,
  amount,
  uri,
  missing,
}: {
  address: string;
  /** Display amount, e.g. "2.1". */
  amount: string;
  uri?: string;
  /** Display amount still owed if a deposit was short. */
  missing?: string;
}) {
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState<"address" | "amount" | null>(null);

  useEffect(() => {
    let cancelled = false;
    import("qrcode")
      .then((QR) => QR.toDataURL(uri ?? address, { margin: 1, width: 220 }))
      .then((url) => !cancelled && setQr(url))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [address, uri]);

  async function copy(text: string, what: "address" | "amount") {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard blocked: the text is selectable anyway */
    }
  }

  return (
    <div>
      <strong>Pay from any wallet or exchange</strong>
      <p className="small muted" style={{ marginTop: 4 }}>
        Binance, Bybit, MiniPay, Valora… Send USD₮ to this order’s own address. No need to connect anything.
      </p>
      {missing && (
        <div className="err" style={{ marginBottom: 8 }}>
          We received part of the payment. Send {missing} USD₮ more to the same address.
        </div>
      )}
      <div className="small muted">Amount</div>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <span className="price">{missing ?? amount} USD₮</span>
        <button type="button" className="btn secondary" style={{ width: "auto", padding: "4px 10px", fontSize: 13 }} onClick={() => copy(missing ?? amount, "amount")}>
          {copied === "amount" ? "Copied" : "Copy"}
        </button>
      </div>
      <div className="small muted" style={{ marginTop: 10 }}>Address</div>
      <code style={{ display: "block" }}>{address}</code>
      <button type="button" className="btn secondary" style={{ marginTop: 6 }} onClick={() => copy(address, "address")}>
        {copied === "address" ? "Address copied" : "Copy address"}
      </button>
      {qr && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={qr} alt="QR code for the deposit address and amount" width={180} height={180} style={{ display: "block", margin: "12px auto 0" }} />
      )}
      <div className="pill warn" style={{ marginTop: 12, display: "block", textAlign: "center" }}>
        Send USD₮ on the Celo network only.
      </div>
      <p className="small muted" style={{ marginTop: 8 }}>
        On an exchange, choose USD₮ → Withdraw → network <strong>Celo</strong>. Exchange fees up to 3% are fine. This page
        updates by itself when it arrives.
      </p>
    </div>
  );
}
