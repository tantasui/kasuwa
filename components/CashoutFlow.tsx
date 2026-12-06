"use client";

/**
 * Cash out cNGN to a Nigerian bank via Paycrest:
 * connect wallet → balance → bank → account number (name check) → amount → quote → confirm
 * → send exactly the amount Paycrest asked for (calldata built by our server, tagged) → status.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createWalletClient, custom, getAddress } from "viem";
import { celo } from "viem/chains";
import type { CashoutView } from "@/lib/cashout";

// Celo fee abstraction: gas paid in USD₮ via its adapter (MiniPay supports this; most wallets don't).
const USDT_FEE_ADAPTER = "0x0E2A3e05bc9A16F5292A6170456A710cb89C6f72";
const MIN = 1_000;
const MAX = 50_000;
const POPULAR = ["OPAYNGPC", "PALMNGPC", "MONINGPC", "KUDANGPC", "GTBINGLA", "ABNGNGLA", "ZEIBNGLA", "FBNINGLA", "UNAFNGLA"];
const LS_KEY = "myshopai:cashout";

type Bank = { code: string; name: string };
type Quote = { rate: string; receiveNgn: number; networkFee: number; estimatedSend: number };

const ngn = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const cngn = (s: string | number) => `${Number(s).toLocaleString("en-NG", { maximumFractionDigits: 2 })} cNGN`;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const newRef = () => `co_${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

async function ensureCelo() {
  const eth = window.ethereum!;
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xa4ec" }] });
  } catch (e: any) {
    if (e?.code === 4902) {
      await eth.request({
        method: "wallet_addEthereumChain",
        params: [{ chainId: "0xa4ec", chainName: "Celo", nativeCurrency: { name: "CELO", symbol: "CELO", decimals: 18 }, rpcUrls: ["https://forno.celo.org"], blockExplorerUrls: ["https://celoscan.io"] }],
      });
    }
  }
}

async function json<T>(res: Response): Promise<T & { error?: string }> {
  return ((await res.json().catch(() => ({ error: "The server didn't answer. Please try again." }))) ?? {}) as T & { error?: string };
}

function Countdown({ until }: { until: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.floor((Date.parse(until) - now) / 1000));
  const mm = String(Math.floor(left / 60)).padStart(2, "0");
  const ss = String(left % 60).padStart(2, "0");
  return <span className={left < 60 ? "countdown low" : "countdown"}>{left > 0 ? `${mm}:${ss}` : "expired"}</span>;
}

export default function CashoutFlow({ initialId, storeSlug }: { initialId?: string; storeSlug?: string }) {
  const [wallet, setWallet] = useState<`0x${string}` | null>(null);
  const [miniPay, setMiniPay] = useState(false);
  const [balance, setBalance] = useState<string | null>(null);
  const [banks, setBanks] = useState<Bank[]>([]);
  const [bank, setBank] = useState("");
  const [account, setAccount] = useState("");
  const [name, setName] = useState<{ value: string; verified: boolean; checking: boolean; error?: string } | null>(null);
  const [amount, setAmount] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [cashout, setCashout] = useState<CashoutView | null>(null);
  const [history, setHistory] = useState<CashoutView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<string>("");

  // Resume a cash-out from ?id= or the last one in this browser.
  useEffect(() => {
    const id = initialId ?? localStorage.getItem(LS_KEY) ?? "";
    if (/^co_[0-9a-f]{16}$/.test(id)) {
      fetch(`/api/cashouts/${id}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((c: CashoutView | null) => c && setCashout(c));
    }
    setMiniPay(!!window.ethereum?.isMiniPay);
    fetch("/api/cashouts/banks").then(async (r) => setBanks((await json<{ banks: Bank[] }>(r)).banks ?? []));
  }, [initialId]);

  const connect = useCallback(async () => {
    setError(null);
    if (!window.ethereum) {
      setError("No wallet found. Open this page in MiniPay, or in a browser with a Celo wallet (Valora, MetaMask).");
      return;
    }
    try {
      const [addr] = (await window.ethereum.request({ method: "eth_requestAccounts" })) as `0x${string}`[];
      await ensureCelo();
      setWallet(getAddress(addr));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  // MiniPay connects without a prompt.
  useEffect(() => {
    if (window.ethereum?.isMiniPay) connect();
  }, [connect]);

  const loadWallet = useCallback(async () => {
    if (!wallet) return;
    const [b, h] = await Promise.all([
      fetch(`/api/cashouts/balance?wallet=${wallet}`, { cache: "no-store" }).then((r) => json<{ cngn: string }>(r)),
      fetch(`/api/cashouts?wallet=${wallet}`, { cache: "no-store" }).then((r) => json<{ cashouts: CashoutView[] }>(r)),
    ]);
    setBalance(b.cngn ?? null);
    setHistory(h.cashouts ?? []);
  }, [wallet]);
  useEffect(() => {
    loadWallet();
  }, [loadWallet]);

  // Check the account name once there are 10 digits and a bank.
  useEffect(() => {
    setName(null);
    if (!bank || !/^\d{10}$/.test(account)) return;
    let live = true;
    setName({ value: "", verified: false, checking: true });
    fetch("/api/cashouts/verify-account", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ institution: bank, accountIdentifier: account }),
    })
      .then((r) => json<{ accountName: string | null }>(r).then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (!live) return;
        if (!ok) setName({ value: "", verified: false, checking: false, error: d.error ?? "We couldn't verify that account." });
        else if (d.accountName) setName({ value: d.accountName, verified: true, checking: false });
        else setName({ value: "", verified: false, checking: false }); // "OK": ask the seller to type it
      });
    return () => {
      live = false;
    };
  }, [bank, account]);

  // Quote as the amount changes.
  const amountNum = Number(amount);
  const amountOk = Number.isInteger(amountNum) && amountNum >= MIN && amountNum <= MAX;
  useEffect(() => {
    setQuote(null);
    setQuoteErr(null);
    if (!amountOk) return;
    const t = setTimeout(async () => {
      const r = await fetch(`/api/cashouts/quote?amount=${amountNum}`, { cache: "no-store" });
      const d = await json<Quote>(r);
      if (r.ok) setQuote(d);
      else setQuoteErr(d.error ?? "No rate right now.");
    }, 400);
    return () => clearTimeout(t);
  }, [amountNum, amountOk]);

  const overBalance = balance !== null && quote !== null && quote.estimatedSend > Number(balance);
  const canConfirm = !!wallet && !!bank && /^\d{10}$/.test(account) && !!name && !name.checking && !name.error && name.value.trim().length > 1 && amountOk && !!quote && !overBalance;

  async function confirm() {
    if (!canConfirm || !wallet) return;
    setBusy("Setting up your cash-out…");
    setError(null);
    ref.current ||= newRef(); // same reference on a retry → never a second order
    try {
      const r = await fetch("/api/cashouts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reference: ref.current, wallet, storeSlug, institution: bank, accountIdentifier: account, accountName: name!.value, amountNgn: amountNum }),
      });
      const d = await json<CashoutView>(r);
      if (!r.ok) throw new Error(d.error ?? "Couldn't set up the cash-out.");
      localStorage.setItem(LS_KEY, d.id);
      window.history.replaceState(null, "", `/cashout?id=${d.id}`);
      setCashout(d);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    if (!cashout || !window.ethereum) return setError("Open this page in the wallet that holds your cNGN.");
    setError(null);
    try {
      const [addr] = (await window.ethereum.request({ method: "eth_requestAccounts" })) as `0x${string}`[];
      if (getAddress(addr) !== getAddress(cashout.wallet)) throw new Error(`Switch to the wallet ${short(cashout.wallet)} to send this.`);
      await ensureCelo();
      if (Date.parse(cashout.send.validUntil) <= Date.now()) throw new Error("This cash-out expired. Start a new one; nothing was sent.");
      setBusy("Confirm in your wallet…");
      const client = createWalletClient({ account: addr, chain: celo, transport: custom(window.ethereum) });
      // Exactly what the server built from Paycrest's amountToTransfer, with our attribution suffix.
      const hash = await client.sendTransaction({
        account: addr,
        to: cashout.send.tx.to,
        data: cashout.send.tx.data,
        value: 0n,
        ...(window.ethereum.isMiniPay ? { feeCurrency: USDT_FEE_ADAPTER } : {}),
      } as any);
      setBusy("Waiting for the transfer to confirm…");
      for (let i = 0; i < 40; i++) {
        const r = await fetch(`/api/cashouts/${cashout.id}/deposit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ txHash: hash }) });
        const d = await json<CashoutView & { pending?: boolean }>(r);
        if (r.ok) {
          setCashout(d);
          break;
        }
        if (!d.pending) throw new Error(d.error ?? "Couldn't confirm the transfer.");
        await new Promise((ok) => setTimeout(ok, 3000));
      }
    } catch (e) {
      const m = (e as Error).message;
      setError(/reject|denied|cancel/i.test(m) ? "You cancelled in the wallet. Nothing was sent." : m.split("\n")[0]);
    } finally {
      setBusy(null);
    }
  }

  // Follow the cash-out until it's paid, refunded or expired.
  useEffect(() => {
    if (!cashout || ["settled", "refunded"].includes(cashout.status)) return;
    if (cashout.status === "expired" && !cashout.depositTx) return;
    const t = setInterval(async () => {
      const r = await fetch(`/api/cashouts/${cashout.id}`, { cache: "no-store" });
      if (r.ok) setCashout(await r.json());
    }, cashout.depositTx ? 4000 : 10000);
    return () => clearInterval(t);
  }, [cashout]);

  function startOver() {
    localStorage.removeItem(LS_KEY);
    window.history.replaceState(null, "", "/cashout");
    ref.current = "";
    setCashout(null);
    setAmount("");
    setError(null);
    loadWallet();
  }

  const sortedBanks = useMemo(() => {
    const popular = POPULAR.map((c) => banks.find((b) => b.code === c)).filter((b): b is Bank => !!b);
    return { popular, rest: banks.filter((b) => !POPULAR.includes(b.code)) };
  }, [banks]);

  // ─── A cash-out in progress ─────────────────────────────────────────────
  if (cashout) {
    const s = cashout.status;
    const sent = !!cashout.depositTx || ["deposited", "processing", "paid", "settled", "refunding", "refunded"].includes(s);
    const paid = ["paid", "settled"].includes(s);
    const step = (done: boolean, now: boolean) => (done ? "done" : now ? "now" : "");
    return (
      <div className="checkout-grid cashout-grid">
        <aside className="pay-card" aria-label="Cash-out">
          <div className="pay-head">
            <span className="label">{paid ? "Paid to your bank" : s === "refunded" ? "Refunded to your wallet" : "You'll receive"}</span>
            <span className="amount">{s === "refunded" ? cngn(cashout.send.amount) : ngn(cashout.receiveNgn)}</span>
            <span className="sub">
              {cashout.bank.name} ··{cashout.bank.accountLast4} · {cashout.bank.accountName}
            </span>
          </div>
          <div className="pay-body">
            {!sent && s === "awaiting_deposit" && (
              <>
                <h2 className="pay-title">Send {cngn(cashout.send.amount)}</h2>
                <p className="small muted" style={{ margin: "0 0 8px" }}>
                  From {short(cashout.wallet)} · price held for <Countdown until={cashout.send.validUntil} />
                </p>
                <dl className="cashout-lines">
                  <dt>Cash-out</dt>
                  <dd>{cngn(cashout.amountCngn)}</dd>
                  <dt>Network fee</dt>
                  <dd>{cngn(Number(cashout.send.amount) - Number(cashout.amountCngn))}</dd>
                  <dt>Rate</dt>
                  <dd>₦{cashout.rate} per cNGN</dd>
                  <dt>Bank receives</dt>
                  <dd>
                    <strong>{ngn(cashout.receiveNgn)}</strong>
                  </dd>
                </dl>
                <button className="btn pill-btn yellow pay-cta" onClick={send} disabled={!!busy}>
                  {busy ?? `Send ${cngn(cashout.send.amount)} from my wallet`}
                </button>
                <p className="pay-note">{miniPay ? "Gas is paid in USD₮ from your MiniPay balance." : "Your wallet needs a little CELO for gas."}</p>
              </>
            )}
            {s === "expired" && !sent && <p>This cash-out expired before anything was sent. Your cNGN is still in your wallet.</p>}
            {sent && (
              <ol className="receipt-steps">
                <li className="done">
                  <span className="n" aria-hidden="true">1</span>
                  <div>
                    <span>Sent {cngn(cashout.send.amount)} from your wallet</span>
                    {cashout.depositTxUrl && (
                      <a className="small" href={cashout.depositTxUrl} target="_blank" rel="noreferrer">
                        Celo receipt
                      </a>
                    )}
                  </div>
                </li>
                <li className={step(paid || s === "refunded", !paid && s !== "refunded")}>
                  <span className="n" aria-hidden="true">2</span>
                  <div>
                    <span>{["refunding", "refunded"].includes(s) ? "The bank transfer couldn't be made" : "Sending naira to your bank"}</span>
                    {!paid && !["refunding", "refunded"].includes(s) && <span className="small muted">Usually under a minute.</span>}
                  </div>
                </li>
                <li className={`final ${paid || s === "refunded" ? "done" : ""}`}>
                  <span className="n" aria-hidden="true">3</span>
                  <div>
                    <span>{s === "refunded" ? "cNGN refunded to your wallet" : s === "refunding" ? "Refunding your cNGN" : `Paid to your bank`}</span>
                    {cashout.paymentReference && <span className="small">Bank receipt: {cashout.paymentReference}</span>}
                  </div>
                </li>
              </ol>
            )}
            {error && <div className="err">{error}</div>}
            {(paid || ["refunded", "expired"].includes(s)) && (
              <button className="btn pill-btn green pay-cta" onClick={startOver}>
                New cash-out
              </button>
            )}
          </div>
        </aside>
      </div>
    );
  }

  // ─── The form ───────────────────────────────────────────────────────────
  return (
    <div className="checkout-grid cashout-grid">
      <aside className="pay-card" aria-label="Cash out">
        <div className="pay-head">
          <span className="label">{wallet ? `Wallet ${short(wallet)}` : "Your wallet"}</span>
          <span className="amount">{balance === null ? "— cNGN" : cngn(balance)}</span>
          <span className="sub">{wallet ? "Available to cash out" : "Connect to see your cNGN"}</span>
        </div>
        <div className="pay-body">
          {!wallet ? (
            <>
              <button className="btn pill-btn yellow pay-cta" onClick={connect}>
                Connect wallet
              </button>
              <p className="pay-note">Use the wallet your store pays into, e.g. MiniPay.</p>
            </>
          ) : (
            <>
              <label htmlFor="bank">Bank</label>
              <select id="bank" value={bank} onChange={(e) => setBank(e.target.value)} required>
                <option value="">{banks.length ? "Choose your bank" : "Loading banks…"}</option>
                <optgroup label="Popular">
                  {sortedBanks.popular.map((b) => (
                    <option key={b.code} value={b.code}>
                      {b.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="All banks">
                  {sortedBanks.rest.map((b) => (
                    <option key={b.code} value={b.code}>
                      {b.name}
                    </option>
                  ))}
                </optgroup>
              </select>

              <label htmlFor="account">Account number</label>
              <input
                id="account"
                inputMode="numeric"
                autoComplete="off"
                maxLength={10}
                placeholder="10 digits"
                value={account}
                onChange={(e) => setAccount(e.target.value.replace(/\D/g, "").slice(0, 10))}
              />
              <p className="small muted" style={{ margin: "4px 0 0" }}>
                OPay or PalmPay with your phone number? Leave out the first 0.
              </p>
              {name?.checking && <p className="small muted">Checking the account…</p>}
              {name?.error && <div className="err">{name.error}</div>}
              {name && !name.checking && !name.error && name.verified && (
                <p className="cashout-name">
                  ✓ <strong>{name.value}</strong>
                </p>
              )}
              {name && !name.checking && !name.error && !name.verified && (
                <>
                  <label htmlFor="accname">Account name</label>
                  <input id="accname" placeholder="As it appears at the bank" value={name.value} onChange={(e) => setName({ ...name, value: e.target.value })} />
                </>
              )}

              <label htmlFor="amount">Amount (cNGN)</label>
              <input
                id="amount"
                inputMode="numeric"
                placeholder={`₦${MIN.toLocaleString("en-NG")} – ₦${MAX.toLocaleString("en-NG")}`}
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 6))}
              />
              {amount && !amountOk && <div className="err">Between ₦1,000 and ₦50,000.</div>}
              {quoteErr && <div className="err">{quoteErr}</div>}
              {quote && (
                <dl className="cashout-lines">
                  <dt>Rate</dt>
                  <dd>₦{quote.rate} per cNGN</dd>
                  <dt>Network fee</dt>
                  <dd>about {cngn(quote.networkFee)}</dd>
                  <dt>You send</dt>
                  <dd>about {cngn(quote.estimatedSend)}</dd>
                  <dt>You&apos;ll receive</dt>
                  <dd>
                    <strong>{ngn(quote.receiveNgn)}</strong>
                  </dd>
                </dl>
              )}
              {overBalance && <div className="err">That&apos;s more than your balance plus the network fee.</div>}
              <button className="btn pill-btn yellow pay-cta" disabled={!canConfirm || !!busy} onClick={confirm}>
                {busy ?? (quote ? `Cash out ${ngn(quote.receiveNgn)}` : "Cash out")}
              </button>
              <p className="pay-note">Next you&apos;ll see the exact amount to send. Nothing leaves your wallet until you confirm it there.</p>
            </>
          )}
          {error && <div className="err">{error}</div>}
        </div>
      </aside>

      {history.length > 0 && (
        <section className="cashout-history">
          <h2>Your cash-outs</h2>
          <ul>
            {history.map((c) => (
              <li key={c.id}>
                <a href={`/cashout?id=${c.id}`} onClick={(e) => (e.preventDefault(), setCashout(c), window.history.replaceState(null, "", `/cashout?id=${c.id}`))}>
                  {ngn(c.receiveNgn)} → {c.bank.name} ··{c.bank.accountLast4}
                </a>
                <span className="small muted">
                  {c.statusLabel}
                  {c.paymentReference ? ` · receipt ${c.paymentReference}` : ""} · {new Date(c.createdAt).toLocaleDateString()}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
