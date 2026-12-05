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

  const due = missing ?? amount;
  return (
    <div>
      {missing && (
        <div className="err" style={{ margin: "0 0 10px" }}>
          Part of your payment arrived. Send {missing} USD₮ more to the same address.
        </div>
      )}
      <label htmlFor="pay-amount" style={{ marginTop: 0 }}>Send exactly</label>
      <div className="field">
        <span id="pay-amount" className="price-big" style={{ fontSize: 24 }}>{due} USD₮</span>
        <button type="button" className="btn secondary small" onClick={() => copy(due, "amount")}>
          {copied === "amount" ? "Copied" : "Copy"}
        </button>
      </div>
      <label htmlFor="pay-address">To this address</label>
      <div className="field">
        <code id="pay-address">{address}</code>
        <button type="button" className="btn secondary small" onClick={() => copy(address, "address")}>
          {copied === "address" ? "Copied" : "Copy"}
        </button>
      </div>
      <strong className="network-warn">Send USD₮ on the Celo network only.</strong>
      {qr && (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="qr" src={qr} alt="QR code with the address and amount, for wallets that scan" width={180} height={180} />
      )}
      <p className="small muted" style={{ marginBottom: 0 }}>
        On Binance, Bybit or another exchange: USD₮ → Withdraw → network <strong>Celo</strong>. Fees up to 3% are fine.
        This page moves on by itself when the money arrives.
      </p>
    </div>
  );
}
