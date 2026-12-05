/**
 * 1200×630 share cards for store and product links (WhatsApp, X, Telegram previews).
 * Same palette as globals.css. Product photos are fetched with a short timeout and
 * only used if they are PNG/JPEG/GIF (what the renderer supports); otherwise the
 * card falls back to the brand gradient.
 */
import { ImageResponse } from "next/og";

export const OG_SIZE = { width: 1200, height: 630 };

const C = { bg: "#fbf7f0", ink: "#1d1a16", muted: "#6f675d", brand: "#0f7b4b", accent: "#f2b33d", line: "#e8e0d4" };

async function imageData(url?: string): Promise<string | null> {
  if (!url || !/^https?:\/\//.test(url)) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !/^image\/(png|jpe?g|gif)/.test(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 4_000_000) return null;
    return `data:${type.split(";")[0]};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export async function shareCard(o: { eyebrow: string; title: string; subtitle?: string; price?: string; imageUrl?: string; footer: string }) {
  const img = await imageData(o.imageUrl);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: C.bg, fontFamily: "sans-serif" }}>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: "56px 64px", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", fontSize: 34, fontWeight: 800, color: C.ink, letterSpacing: -1 }}>
            MyShop<span style={{ color: C.brand }}> AI</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: 24, color: C.brand, fontWeight: 700, marginBottom: 12 }}>{o.eyebrow}</div>
            <div style={{ display: "flex", fontSize: img ? 60 : 72, fontWeight: 800, color: C.ink, lineHeight: 1.05, letterSpacing: -2 }}>
              {clip(o.title, 60)}
            </div>
            {o.subtitle && (
              <div style={{ display: "flex", fontSize: 28, color: C.muted, marginTop: 16, lineHeight: 1.3 }}>{clip(o.subtitle, 110)}</div>
            )}
            {o.price && <div style={{ display: "flex", fontSize: 52, fontWeight: 800, color: C.brand, marginTop: 20 }}>{o.price}</div>}
          </div>
          <div style={{ display: "flex", fontSize: 22, color: C.muted, borderTop: `2px solid ${C.line}`, paddingTop: 18 }}>{o.footer}</div>
        </div>
        {img ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={img} alt="" width={460} height={630} style={{ width: 460, height: 630, objectFit: "cover" }} />
        ) : (
          <div style={{ width: 24, height: 630, display: "flex", background: C.accent }} />
        )}
      </div>
    ),
    OG_SIZE,
  );
}

/** The card font has no ₦ or ₮ glyphs: write "NGN 3,000" and "USDT". */
export const ngnText = (n: number) => `NGN ${n.toLocaleString("en-NG")}`;
