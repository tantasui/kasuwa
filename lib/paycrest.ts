/**
 * Paycrest Sender API v2 (https://docs.paycrest.io): off-ramp cNGN on Celo → a Nigerian bank.
 * The API key (API-Key header) and the webhook secret stay on the server.
 * Network and token codes are the ones GET /v2/tokens returns: network "celo", symbol "CNGN".
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const PAYCREST_API = "https://api.paycrest.io/v2";
export const PAYCREST_NETWORK = "celo";
export const PAYCREST_TOKEN = "CNGN";
export const PAYCREST_FIAT = "NGN";

export const paycrestEnabled = () => !!process.env.PAYCREST_API_KEY?.trim();
const apiKey = () => process.env.PAYCREST_API_KEY?.trim() ?? "";

/** An error with the HTTP status Paycrest returned (0 = network). Messages are safe to show. */
export class PaycrestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type Envelope<T> = { status?: string; message?: string; data?: T };

async function call<T>(path: string, init: RequestInit & { auth?: boolean } = {}, fetcher: typeof fetch = fetch): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (init.body) headers["content-type"] = "application/json";
  if (init.auth) {
    if (!apiKey()) throw new PaycrestError("Bank cash-out isn't set up on this server.", 503);
    headers["API-Key"] = apiKey();
  }
  let res: Response;
  try {
    res = await fetcher(`${PAYCREST_API}${path}`, {
      ...init,
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new PaycrestError("Couldn't reach the bank payout service. Please try again.", 0);
  }
  const body = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!res.ok || body?.status === "error") {
    const detail = (body?.data as { message?: string } | undefined)?.message;
    throw new PaycrestError(detail || body?.message || `Payout service error (${res.status})`, res.status);
  }
  return body?.data as T;
}

// ─── Public data ──────────────────────────────────────────────────────────

export type Institution = { name: string; code: string; type: string };
export type TokenInfo = { symbol: string; contractAddress: string; decimals: number; baseCurrency: string; network: string; networkFee: string };
export type SellQuote = { rate: string; providerIds: string[]; orderType?: string; refundTimeoutMinutes?: number };

const memo = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  const value = await load();
  memo.set(key, { at: Date.now(), value });
  return value;
}

/** NGN banks and wallets, sorted by name. */
export const listInstitutions = (fetcher?: typeof fetch) =>
  cached("institutions:NGN", 60 * 60_000, async () =>
    (await call<Institution[]>(`/institutions/${PAYCREST_FIAT}`, {}, fetcher)).sort((a, b) => a.name.localeCompare(b.name)),
  );

/** CNGN on Celo as Paycrest lists it (networkFee is in cNGN). */
export const cngnToken = (fetcher?: typeof fetch) =>
  cached("token:celo:CNGN", 10 * 60_000, async () => {
    const all = await call<TokenInfo[]>("/tokens", {}, fetcher);
    const t = all.find((x) => x.symbol === PAYCREST_TOKEN && x.network === PAYCREST_NETWORK);
    if (!t) throw new PaycrestError("cNGN on Celo isn't available for bank cash-out right now.", 503);
    return t;
  });

/** Public off-ramp quote: naira per 1 cNGN for this amount (data.sell). */
export async function sellQuote(amountCngn: number, fetcher?: typeof fetch): Promise<SellQuote> {
  const data = await call<{ sell?: SellQuote }>(
    `/rates/${PAYCREST_NETWORK}/${PAYCREST_TOKEN}/${amountCngn}/${PAYCREST_FIAT}?side=sell`,
    {},
    fetcher,
  );
  if (!data?.sell?.rate) throw new PaycrestError("No bank payout rate is available for that amount right now.", 404);
  return data.sell;
}

// ─── Authenticated ────────────────────────────────────────────────────────

/** The account holder's name, or null when the bank returns "OK" (no name lookup). */
export async function verifyAccount(institution: string, accountIdentifier: string, fetcher?: typeof fetch): Promise<string | null> {
  const data = await call<string>(
    "/verify-account",
    { method: "POST", auth: true, body: JSON.stringify({ institution, accountIdentifier }) },
    fetcher,
  );
  const name = String(data ?? "").trim();
  return !name || name.toUpperCase() === "OK" ? null : name;
}

export interface PaycrestOrder {
  id: string;
  status: string;
  amount: string;
  rate?: string;
  senderFee?: string;
  transactionFee?: string;
  reference?: string;
  txHash?: string | null;
  paymentReference?: string | null;
  providerAccount?: {
    network?: string;
    receiveAddress?: string;
    validUntil?: string;
    amountToTransfer?: string;
    currency?: string;
    memo?: string;
  };
}

export interface OfframpRequest {
  amount: string;
  refundAddress: string;
  institution: string;
  accountIdentifier: string;
  accountName: string;
  reference: string;
}

export function offrampBody(r: OfframpRequest) {
  return {
    amount: r.amount,
    source: { type: "crypto", currency: PAYCREST_TOKEN, network: PAYCREST_NETWORK, refundAddress: r.refundAddress },
    destination: {
      type: "fiat",
      currency: PAYCREST_FIAT,
      recipient: {
        institution: r.institution,
        accountIdentifier: r.accountIdentifier,
        accountName: r.accountName,
        memo: "MyShop AI payout",
      },
    },
    reference: r.reference,
  };
}

export const createOfframpOrder = (r: OfframpRequest, fetcher?: typeof fetch) =>
  call<PaycrestOrder>("/sender/orders", { method: "POST", auth: true, body: JSON.stringify(offrampBody(r)) }, fetcher);

export const getPaycrestOrder = (id: string, fetcher?: typeof fetch) =>
  call<PaycrestOrder>(`/sender/orders/${encodeURIComponent(id)}`, { auth: true }, fetcher);

// ─── Webhooks ─────────────────────────────────────────────────────────────

/**
 * X-Paycrest-Signature is the hex HMAC-SHA256 of the raw body keyed with the API secret.
 * Per the docs: trim + lowercase the header and compare the hex STRINGS timing-safely
 * (never hex-decode the header).
 */
export function verifyPaycrestSignature(rawBody: string, header: string | null | undefined, secret: string | undefined): boolean {
  const sig = (header ?? "").trim().toLowerCase();
  const key = (secret ?? "").trim();
  if (!sig || !key) return false;
  const computed = createHmac("sha256", key).update(Buffer.from(rawBody, "utf8")).digest("hex");
  if (computed.length !== sig.length) return false;
  return timingSafeEqual(Buffer.from(computed, "utf8"), Buffer.from(sig, "utf8"));
}
