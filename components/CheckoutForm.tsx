"use client";

import { useState } from "react";

export default function CheckoutForm({ productId, maxQty, digital = false }: { productId: string; maxQty: number; digital?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          productId,
          quantity: Number(f.get("quantity") || 1),
          name: String(f.get("name") || ""),
          contact: String(f.get("contact") || ""),
          email: String(f.get("email") || "").trim(),
          address: String(f.get("address") || "") || undefined,
          note: String(f.get("note") || "") || undefined,
          refundAddress: String(f.get("refundAddress") || "").trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not start checkout");
      window.location.href = `/orders/${data.orderId}`;
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      {digital ? (
        <>
          <label htmlFor="name">Your name</label>
          <input id="name" name="name" required placeholder="e.g. Tunde" />
          <label htmlFor="email">Your email</label>
          <input id="email" name="email" type="email" required autoComplete="email" placeholder="Your download link is sent here" />
          <label htmlFor="contact">Phone / WhatsApp</label>
          <input id="contact" name="contact" required type="tel" autoComplete="tel" placeholder="So the seller can reach you" />
        </>
      ) : (
        <>
          <label htmlFor="quantity">Quantity</label>
          <input id="quantity" name="quantity" type="number" inputMode="numeric" min={1} max={Math.max(1, maxQty)} defaultValue={1} />
          <label htmlFor="name">Deliver to (name)</label>
          <input id="name" name="name" required placeholder="e.g. Mama Chioma" />
          <label htmlFor="contact">Phone / WhatsApp</label>
          <input id="contact" name="contact" required type="tel" autoComplete="tel" placeholder="+234…" />
          <label htmlFor="email">Your email</label>
          <input id="email" name="email" type="email" required autoComplete="email" placeholder="For your receipt" />
          <label htmlFor="address">Delivery address</label>
          <textarea id="address" name="address" rows={2} placeholder="Street, area, city" />
          <label htmlFor="note">Note to seller (optional)</label>
          <input id="note" name="note" placeholder="Colour, size, gift message…" />
        </>
      )}
      <details className="more">
        <summary>Paying from an exchange? Add a refund address</summary>
        <label htmlFor="refundAddress">Refund address (optional)</label>
        <input id="refundAddress" name="refundAddress" placeholder="0x… your own Celo wallet" pattern="^0x[0-9a-fA-F]{40}$" />
        <p className="small muted">
          Only used if the order can’t be completed. Refunds can’t go back to an exchange’s sending address, so give a
          wallet you control.
        </p>
      </details>
      <button className="btn pill-btn yellow pay-cta" disabled={busy}>
        {busy ? "Locking your price…" : "Continue to payment →"}
      </button>
      {error && <div className="err">{error}</div>}
    </form>
  );
}
