"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useCallback, useEffect, useRef, useState } from "react";

type Card =
  | { type: "store"; storeName: string; storeUrl: string }
  | { type: "product"; name: string; price: string; imageUrl?: string; url: string; digital: boolean };
type ToolOut = { ok: true; summary: string; card?: Card } | { ok: false; error: string };
type Limit = { error: string; kind?: string; mcp?: string };

const STARTERS = ["I sell ankara bags", "I sell an e-book", "I bake cakes"];
const WORKING: Record<string, string> = {
  create_store: "Opening your store…",
  add_product: "Adding the product…",
  update_product: "Updating the product…",
  update_store: "Updating your store…",
  view_store: "Looking at your store…",
  list_orders: "Checking your orders…",
};
const PHOTO_LINE = /\n*Photo uploaded: \S+\s*$/;
const MAX_PHOTO = 5 * 1024 * 1024;
const PHOTO_EDGE = 1600;

/** Resize to at most 1600px on the long edge and re-encode as JPEG. Small images pass through. */
async function shrinkPhoto(file: File): Promise<File> {
  const small = file.size <= 600 * 1024 && ["image/jpeg", "image/png", "image/webp"].includes(file.type);
  if (small) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#ffffff"; // transparent PNGs become white, not black, as JPEG
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.85));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

declare global {
  interface Window {
    turnstile?: {
      render(el: HTMLElement, o: { sitekey: string; callback: (t: string) => void; "error-callback"?: () => void; theme?: string }): string;
      reset(id?: string): void;
    };
  }
}

function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s)]+)/g);
  return (
    <>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noreferrer">
            {p.replace(/^https?:\/\//, "")}
          </a>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

function StoreCardView({ card }: { card: Extract<Card, { type: "store" }> }) {
  const share = `https://wa.me/?text=${encodeURIComponent(`My store ${card.storeName} is open. Shop here: ${card.storeUrl}`)}`;
  return (
    <div className="chat-card store">
      <span className="small">Your store is live</span>
      <strong>{card.storeName}</strong>
      <div className="chat-card-actions">
        <a className="btn pill-btn yellow small" href={card.storeUrl} target="_blank" rel="noreferrer">
          Open my store
        </a>
        <a className="btn pill-btn green small" href={share} target="_blank" rel="noreferrer">
          Share on WhatsApp
        </a>
        <a className="btn pill-btn outline-green small" href="/api/chat/dashboard" target="_blank" rel="noreferrer">
          My dashboard
        </a>
      </div>
    </div>
  );
}

function ProductCardView({ card }: { card: Extract<Card, { type: "product" }> }) {
  return (
    <a className="chat-card product" href={card.url} target="_blank" rel="noreferrer">
      {card.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={card.imageUrl} alt="" />
      ) : (
        <span className="ph" aria-hidden="true">{card.name.charAt(0).toUpperCase()}</span>
      )}
      <span className="meta">
        <span className="small">{card.digital ? "Digital product added" : "Product added"}</span>
        <strong>{card.name}</strong>
        <span className="price">{card.price}</span>
      </span>
    </a>
  );
}

function Part({ part, role }: { part: UIMessage["parts"][number]; role: UIMessage["role"] }) {
  if (part.type === "text") {
    const text = role === "user" ? part.text.replace(PHOTO_LINE, "") : part.text;
    return text.trim() ? (
      <p className="msg-text">
        <Linkified text={text} />
      </p>
    ) : null;
  }
  if (part.type === "file" && part.mediaType.startsWith("image/")) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="msg-photo" src={part.url} alt="Your product photo" />;
  }
  if (part.type.startsWith("tool-")) {
    const name = part.type.slice(5);
    const p = part as { state: string; output?: ToolOut };
    if (p.state === "output-available") {
      const card = p.output?.ok ? p.output.card : undefined;
      if (card?.type === "store") return <StoreCardView card={card} />;
      if (card?.type === "product") return <ProductCardView card={card} />;
      return null;
    }
    if (p.state === "output-error") return null;
    return <span className="chat-working">{WORKING[name] ?? "Working…"}</span>;
  }
  return null;
}

export default function SellerChat({
  enabled,
  siteKey,
  uploads,
  mcpUrl,
  full = false,
}: {
  enabled: boolean;
  siteKey?: string;
  uploads: boolean;
  mcpUrl: string;
  /** The full-page chat at /chat: fills the window and has no "open full screen" link. */
  full?: boolean;
}) {
  const { messages, sendMessage, setMessages, status, error, clearError } = useChat({
    transport: new DefaultChatTransport({ api: "/api/chat" }),
  });
  const [input, setInput] = useState("");
  const [human, setHuman] = useState(!siteKey);
  const [pending, setPending] = useState<string | null>(null);
  const [photo, setPhoto] = useState<{ url: string; mediaType: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const widget = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const textBox = useRef<HTMLTextAreaElement>(null);

  // Grow the message box with its text (pasted prompts included), up to a cap, then scroll.
  useEffect(() => {
    const el = textBox.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, full ? 320 : 200)}px`;
  }, [input, full]);

  const busy = status === "submitted" || status === "streaming";

  // The server's refusal (limit, budget, expired human check) comes back as JSON in the error message.
  let limit: Limit | null = null;
  if (error) {
    try {
      limit = JSON.parse(error.message) as Limit;
    } catch {
      limit = { error: "Something went wrong. Please try again." };
    }
  }

  const send = useCallback(
    (text: string) => {
      const t = text.trim();
      if ((!t && !photo) || busy) return;
      if (!human) {
        setPending(t);
        return;
      }
      clearError();
      setNote(null);
      if (photo) {
        sendMessage({
          text: `${t || "Here’s a photo of my product."}\n\nPhoto uploaded: ${photo.url}`,
          files: [{ type: "file", mediaType: photo.mediaType, url: photo.url }],
        });
        setPhoto(null);
      } else {
        sendMessage({ text: t });
      }
      setInput("");
    },
    [busy, clearError, human, photo, sendMessage],
  );

  // Turnstile: render the widget until this browser passes once.
  useEffect(() => {
    if (!enabled || !siteKey || human) return;
    const mount = () => {
      if (!widget.current || !window.turnstile || widgetId.current) return;
      widgetId.current = window.turnstile.render(widget.current, {
        sitekey: siteKey,
        theme: "light",
        callback: async (token) => {
          const res = await fetch("/api/chat/verify", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ token }),
          });
          if (res.ok) setHuman(true);
          else window.turnstile?.reset(widgetId.current ?? undefined);
        },
      });
    };
    if (window.turnstile) return mount();
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = mount;
    document.head.appendChild(s);
  }, [enabled, siteKey, human]);

  // A message typed before the check passed goes out as soon as it does.
  useEffect(() => {
    if (human && pending !== null) {
      const t = pending;
      setPending(null);
      send(t);
    }
  }, [human, pending, send]);

  // An expired human check: show the widget again.
  useEffect(() => {
    if (limit?.kind === "verify" && siteKey) {
      setHuman(false);
      widgetId.current = null;
    }
  }, [limit?.kind, siteKey]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [messages, status]);

  // Start over: forget this chat's store (it stays live) and clear the conversation.
  async function newStore() {
    if (busy) return;
    if (messages.length && !window.confirm("Start a new store? This clears the chat. Your current store stays live.")) return;
    await fetch("/api/chat/reset", { method: "POST" }).catch(() => null);
    setMessages([]);
    clearError();
    setInput("");
    setPhoto(null);
    setNote(null);
  }

  async function pickPhoto(picked: File | undefined) {
    if (!picked) return;
    setUploading(true);
    setNote(null);
    try {
      // Phone photos are often 3–8 MB (or HEIC): shrink to a JPEG first so the upload is
      // small and quick on mobile data. Falls back to the original if the browser can't decode it.
      const f = await shrinkPhoto(picked);
      if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) throw new Error("Please choose a JPEG, PNG or WebP photo.");
      if (f.size > MAX_PHOTO) throw new Error("That photo is over 5 MB. Try a smaller one.");
      const form = new FormData();
      form.append("file", f);
      const res = await fetch("/api/chat/upload", { method: "POST", body: form });
      const data = (await res.json().catch(() => null)) as { url?: string; mediaType?: string; error?: string } | null;
      if (!res.ok || !data?.url) {
        throw new Error(data?.error ?? "The photo didn’t upload (the connection may have dropped). Please try again.");
      }
      setPhoto({ url: data.url, mediaType: data.mediaType ?? "image/jpeg" });
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  if (!enabled) {
    return (
      <div className="seller-chat">
        <div className="chat-head">
          <span>MyShop AI assistant</span>
        </div>
        <div className="chat-scroll">
          <p className="msg-text them">
            The on-site assistant is switched off right now. You can open your store from Claude instead: add{" "}
            <code>{mcpUrl}</code> as a connector.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`seller-chat${full ? " full" : ""}`} id="build">
      <div className="chat-head">
        <span>MyShop AI assistant</span>
        <span className="chat-head-actions">
          {messages.length > 0 && (
            <button type="button" className="chat-expand" onClick={newStore} disabled={busy}>
              New store
            </button>
          )}
          {full ? (
            <span className="live">Live</span>
          ) : (
            <a className="chat-expand" href="/chat" target="_blank" rel="noreferrer">
              Open full screen ↗
            </a>
          )}
        </span>
      </div>
      <div className="chat-scroll" ref={scroller} aria-live="polite">
        <div className="msg them">
          <p className="msg-text">Hi! I’ll set up your online store right here, in a few minutes. What do you sell?</p>
        </div>
        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.role === "user" ? "me" : "them"}`}>
            {m.parts.map((p, i) => (
              <Part key={i} part={p} role={m.role} />
            ))}
          </div>
        ))}
        {status === "submitted" && (
          <div className="msg them">
            <span className="chat-working">Thinking…</span>
          </div>
        )}
        {limit && (
          <div className="chat-limit" role="alert">
            {limit.error.split(limit.mcp ?? "\u0000")[0]}
            {limit.mcp && <code>{limit.mcp}</code>}
          </div>
        )}
      </div>

      {messages.length === 0 && (
        <div className="chat-chips">
          {STARTERS.map((s) => (
            <button key={s} type="button" onClick={() => send(s)} disabled={busy}>
              {s}
            </button>
          ))}
        </div>
      )}

      {!human && (
        <div className="chat-verify">
          <span className="small">{pending ? "One quick check, then I’ll reply." : "A quick check that you’re human:"}</span>
          <div ref={widget} />
        </div>
      )}

      {photo && (
        <div className="chat-attach">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.url} alt="Photo ready to send" />
          <span className="small">Photo ready. Add a note or just send.</span>
          <button type="button" className="link" onClick={() => setPhoto(null)}>
            Remove
          </button>
        </div>
      )}
      {note && <div className="chat-note">{note}</div>}

      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        {uploads && (
          <>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => pickPhoto(e.target.files?.[0])}
            />
            <button
              type="button"
              className="chat-icon"
              aria-label="Add a product photo"
              disabled={uploading || busy}
              onClick={() => fileInput.current?.click()}
            >
              {uploading ? "…" : (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                  <circle cx="12" cy="13" r="3.5" />
                </svg>
              )}
            </button>
          </>
        )}
        <label htmlFor="chat-text" className="sr-only">
          Message the assistant
        </label>
        <textarea
          id="chat-text"
          ref={textBox}
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends; Shift+Enter (or Enter while composing) adds a new line.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(input);
            }
          }}
          placeholder={messages.length ? "Type your reply…" : "Tell me what you sell…"}
          autoComplete="off"
          enterKeyHint="send"
          maxLength={2000}
        />
        <button type="submit" className="btn pill-btn yellow small" disabled={busy || (!input.trim() && !photo)}>
          Send
        </button>
      </form>
    </div>
  );
}
