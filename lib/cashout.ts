/**
 * "Cash out to bank": a seller sends cNGN from their own wallet to a Paycrest off-ramp
 * order and receives naira in a Nigerian bank account. Seller payouts (cNGN to the
 * seller's wallet) are unchanged; this runs afterwards, from the seller's wallet.
 *
 * - One Paycrest order per reference (our cash-out id), guarded by a KV setNX lock.
 * - The amount the seller sends is ALWAYS Paycrest's providerAccount.amountToTransfer;
 *   the calldata (ERC-20 transfer + our ERC-8021 suffix) is built here, never by the client.
 * - Status moves on webhooks (branching on `event`), with GET /v2/sender/orders/{id} as fallback.
 */
import { randomBytes } from "node:crypto";
import { encodeFunctionData, erc20Abi, getAddress, parseEventLogs, parseUnits, formatUnits, type Address, type Hex } from "viem";
import { TOKENS, isAddress } from "./config";
import { explorerTx, publicClient, tagData } from "./chain";
import { kv } from "./db";
import {
  PaycrestError,
  createOfframpOrder,
  getPaycrestOrder,
  listInstitutions,
  sellQuote,
  type PaycrestOrder,
} from "./paycrest";

export const CASHOUT_MIN_NGN = 1_000;
export const CASHOUT_MAX_NGN = 50_000;
/** Refuse an order whose fees would take more than this on top of the amount. */
const MAX_FEE_BPS = 1_000; // 10%
const MAX_FEE_FLAT = 200; // cNGN

export type CashoutStatus =
  | "awaiting_deposit"
  | "expired"
  | "deposited"
  | "processing"
  | "refunding"
  | "paid"
  | "settled"
  | "refunded";

/** Forward-only: a late or replayed event never moves a cash-out backwards. */
const RANK: Record<CashoutStatus, number> = {
  awaiting_deposit: 0,
  expired: 1,
  deposited: 2,
  processing: 3,
  refunding: 4,
  paid: 5,
  settled: 6,
  refunded: 6,
};
export const FINAL_CASHOUT: CashoutStatus[] = ["settled", "refunded"];
/** Paid to the bank as far as the seller is concerned. */
export const PAID_CASHOUT: CashoutStatus[] = ["paid", "settled"];

export interface Cashout {
  id: string;
  wallet: Address;
  storeSlug?: string;
  bank: { code: string; name: string; accountLast4: string; accountName: string };
  /** cNGN credited to the order (what the bank payout is priced on). */
  amount: string;
  /** Naira the bank receives: amount × rate. */
  receiveNgn: number;
  rate: string;
  fees: { sender: string; transaction: string };
  paycrest: { orderId: string; receiveAddress: Address; amountToTransfer: string; validUntil: string };
  /** The transfer the seller's wallet signs: built by us, tagged, amount from Paycrest. */
  tx: { to: Address; data: Hex; value: "0" };
  status: CashoutStatus;
  events: string[];
  depositTx?: string;
  paymentReference?: string;
  settleTx?: string;
  createdAt: string;
  updatedAt: string;
}

const key = (id: string) => `cashout:${id}`;
const refKey = (ref: string) => `cashout:ref:${ref}`;
const pcKey = (orderId: string) => `cashout:pc:${orderId}`;
const ALL = "cashouts";
const byWallet = (w: string) => `cashouts:wallet:${w.toLowerCase()}`;

export const newCashoutId = () => `co_${randomBytes(8).toString("hex")}`;
export const isCashoutId = (s: string) => /^co_[0-9a-f]{16}$/.test(s);

export const getCashout = (id: string) => kv.get<Cashout>(key(id));
async function save(c: Cashout) {
  c.updatedAt = new Date().toISOString();
  await kv.set(key(c.id), c as never);
}

// ─── Calldata ─────────────────────────────────────────────────────────────

/** ERC-20 transfer of cNGN to the Paycrest receive address, with our ERC-8021 attribution suffix. */
export function cashoutTransferTx(receiveAddress: Address, amountToTransfer: string): Cashout["tx"] {
  const atomic = parseUnits(amountToTransfer, TOKENS.CNGN.decimals);
  if (atomic <= 0n) throw new PaycrestError("The payout service returned an invalid amount.", 502);
  const data = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [receiveAddress, atomic] });
  return { to: TOKENS.CNGN.address, data: tagData(data), value: "0" };
}

// ─── Create ───────────────────────────────────────────────────────────────

export interface CashoutInput {
  reference?: string;
  wallet: string;
  storeSlug?: string;
  institution: string;
  accountIdentifier: string;
  accountName: string;
  amountNgn: number;
}

export function validateCashoutInput(i: CashoutInput): string | null {
  if (!isAddress(i.wallet)) return "Connect the wallet that holds your cNGN.";
  if (!/^\d{10}$/.test(i.accountIdentifier)) return "Nigerian account numbers are 10 digits.";
  if (!Number.isInteger(i.amountNgn) || i.amountNgn < CASHOUT_MIN_NGN || i.amountNgn > CASHOUT_MAX_NGN) {
    return `Cash out between ₦${CASHOUT_MIN_NGN.toLocaleString("en-NG")} and ₦${CASHOUT_MAX_NGN.toLocaleString("en-NG")}.`;
  }
  if (i.accountName.trim().length < 2) return "Enter the account holder's name.";
  if (i.reference !== undefined && !isCashoutId(i.reference)) return "Invalid reference.";
  return null;
}

/** Check the Paycrest response before showing it to a seller: right chain, a real address, sane fees, no memo. */
export function checkOrder(order: PaycrestOrder, amount: number): { receiveAddress: Address; amountToTransfer: string; validUntil: string } {
  const pa = order.providerAccount;
  if (!order.id || !pa?.receiveAddress || !isAddress(pa.receiveAddress) || !pa.amountToTransfer || !pa.validUntil) {
    throw new PaycrestError("The payout service returned an incomplete order. Please try again.", 502);
  }
  if (pa.network && pa.network.toLowerCase() !== "celo") throw new PaycrestError("The payout order isn't on Celo.", 502);
  if (pa.currency && pa.currency.toUpperCase() !== "CNGN") throw new PaycrestError("The payout order isn't in cNGN.", 502);
  // A memo can't ride along with an ERC-20 transfer, and without it the deposit isn't credited.
  if (pa.memo) throw new PaycrestError("This payout route needs a deposit memo, which a Celo wallet transfer can't carry. Please try again later.", 502);
  const send = Number(pa.amountToTransfer);
  if (!Number.isFinite(send) || send < amount || send > amount + Math.max(MAX_FEE_FLAT, (amount * MAX_FEE_BPS) / 10_000)) {
    throw new PaycrestError("The payout fee came back unexpectedly high, so we stopped. Please try again.", 502);
  }
  return { receiveAddress: getAddress(pa.receiveAddress), amountToTransfer: pa.amountToTransfer, validUntil: pa.validUntil };
}

export type CreateResult = { cashout: Cashout; duplicate: boolean };

/**
 * Create the Paycrest order. The same reference never creates a second order: a repeat
 * returns the cash-out already made (or 409 while the first call is still running).
 */
export async function createCashout(input: CashoutInput, fetcher?: typeof fetch): Promise<CreateResult> {
  const problem = validateCashoutInput(input);
  if (problem) throw new PaycrestError(problem, 400);
  const id = input.reference ?? newCashoutId();
  if (!(await kv.setNX(refKey(id), Date.now(), 7 * 24 * 3600))) {
    const existing = await getCashout(id);
    if (existing) return { cashout: existing, duplicate: true };
    throw new PaycrestError("This cash-out is already being set up.", 409);
  }
  const wallet = getAddress(input.wallet);
  try {
    const banks = await listInstitutions(fetcher).catch(() => []);
    const bankName = banks.find((b) => b.code === input.institution)?.name ?? input.institution;
    const order = await createOfframpOrder(
      {
        amount: String(input.amountNgn),
        refundAddress: wallet,
        institution: input.institution,
        accountIdentifier: input.accountIdentifier,
        accountName: input.accountName.trim(),
        reference: id,
      },
      fetcher,
    );
    const pa = checkOrder(order, input.amountNgn);
    const rate = order.rate ?? (await sellQuote(input.amountNgn, fetcher)).rate;
    const now = new Date().toISOString();
    const cashout: Cashout = {
      id,
      wallet,
      storeSlug: input.storeSlug,
      bank: { code: input.institution, name: bankName, accountLast4: input.accountIdentifier.slice(-4), accountName: input.accountName.trim() },
      amount: String(input.amountNgn),
      receiveNgn: Math.floor(input.amountNgn * Number(rate) * 100) / 100,
      rate,
      fees: { sender: order.senderFee ?? "0", transaction: order.transactionFee ?? "0" },
      paycrest: { orderId: order.id, ...pa },
      tx: cashoutTransferTx(pa.receiveAddress, pa.amountToTransfer),
      status: "awaiting_deposit",
      events: [],
      createdAt: now,
      updatedAt: now,
    };
    await save(cashout);
    await kv.set(pcKey(order.id), id);
    await kv.addToList(ALL, id);
    await kv.addToList(byWallet(wallet), id);
    return { cashout, duplicate: false };
  } catch (e) {
    // Nothing was saved: let the same reference try again.
    await kv.del(refKey(id));
    throw e;
  }
}

// ─── Status ───────────────────────────────────────────────────────────────

const EVENT_STATUS: Record<string, CashoutStatus> = {
  "payment_order.deposited": "deposited",
  "payment_order.pending": "processing",
  "payment_order.validated": "paid",
  "payment_order.settling": "paid",
  "payment_order.settled": "settled",
  "payment_order.refunding": "refunding",
  "payment_order.refunded": "refunded",
  "payment_order.expired": "expired",
};

type EventData = { status?: string; txHash?: string | null; paymentReference?: string | null };

/**
 * Apply one Paycrest event. Branches on `event`, never on data.status (some events,
 * like compliance_hold, aren't status changes). Unknown events change nothing.
 */
export function applyEvent(c: Cashout, event: string, data: EventData = {}): { cashout: Cashout; changed: boolean } {
  const next = EVENT_STATUS[event];
  if (!next) return { cashout: c, changed: false };
  const out: Cashout = { ...c, events: c.events.includes(event) ? c.events : [...c.events, event] };
  if (RANK[next] > RANK[c.status]) out.status = next;
  if (data.paymentReference && !out.paymentReference) out.paymentReference = data.paymentReference;
  if (event === "payment_order.settled" && data.txHash && !out.settleTx) out.settleTx = data.txHash;
  const changed = out.status !== c.status || out.events !== c.events || out.paymentReference !== c.paymentReference || out.settleTx !== c.settleTx;
  return { cashout: changed ? out : c, changed };
}

/** The event a polled order status corresponds to (for the GET fallback). */
export function statusEvent(status: string): string | null {
  if (status === "fulfilling" || status === "fulfilled") return "payment_order.pending";
  return EVENT_STATUS[`payment_order.${status}`] ? `payment_order.${status}` : null;
}

/** Webhook entry point: find our cash-out by Paycrest id (or our reference) and apply the event. */
export async function handlePaycrestEvent(event: string, data: EventData & { id?: string; reference?: string }): Promise<Cashout | null> {
  const id = (data.id && (await kv.get<string>(pcKey(data.id)))) || (data.reference && isCashoutId(data.reference) ? data.reference : null);
  if (!id) return null;
  const c = await getCashout(id);
  if (!c) return null;
  const r = applyEvent(c, event, data);
  if (r.changed) await save(r.cashout);
  return r.cashout;
}

/** Polling fallback: ask Paycrest for the order at most every 5 s per cash-out. */
export async function refreshCashout(c: Cashout, fetcher?: typeof fetch): Promise<Cashout> {
  if (FINAL_CASHOUT.includes(c.status)) return c;
  if (c.status === "expired" && Date.now() - Date.parse(c.paycrest.validUntil) > 60 * 60_000) return c;
  if (!(await kv.setNX(`cashout:poll:${c.id}`, Date.now(), 5))) return c;
  try {
    const o = await getPaycrestOrder(c.paycrest.orderId, fetcher);
    const ev = statusEvent(o.status);
    if (!ev) return c;
    const r = applyEvent(c, ev, o);
    if (r.changed) await save(r.cashout);
    return r.cashout;
  } catch {
    return c;
  }
}

// ─── The seller's deposit ─────────────────────────────────────────────────

/**
 * Record the seller's transfer after checking it on-chain: a successful cNGN Transfer
 * from the seller's wallet to the receive address for exactly amountToTransfer.
 */
export async function recordDeposit(c: Cashout, txHash: string): Promise<{ ok: true; cashout: Cashout } | { ok: false; pending?: boolean; error: string }> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return { ok: false, error: "That isn't a transaction hash." };
  if (c.depositTx) return c.depositTx.toLowerCase() === txHash.toLowerCase() ? { ok: true, cashout: c } : { ok: false, error: "A different transfer is already recorded." };
  let receipt;
  try {
    receipt = await publicClient.getTransactionReceipt({ hash: txHash as Hex });
  } catch {
    return { ok: false, pending: true, error: "Waiting for the transfer to confirm." };
  }
  if (receipt.status !== "success") return { ok: false, error: "That transfer failed on-chain." };
  const want = parseUnits(c.paycrest.amountToTransfer, TOKENS.CNGN.decimals);
  const logs = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs });
  const match = logs.some(
    (l) =>
      l.address.toLowerCase() === TOKENS.CNGN.address.toLowerCase() &&
      l.args.from.toLowerCase() === c.wallet.toLowerCase() &&
      l.args.to.toLowerCase() === c.paycrest.receiveAddress.toLowerCase() &&
      l.args.value === want,
  );
  if (!match) return { ok: false, error: "That transaction isn't the cNGN transfer for this cash-out." };
  const out: Cashout = { ...c, depositTx: txHash };
  await save(out);
  return { ok: true, cashout: out };
}

// ─── Views and lists ──────────────────────────────────────────────────────

export const CASHOUT_LABEL: Record<CashoutStatus, string> = {
  awaiting_deposit: "Waiting for your cNGN",
  expired: "Expired (nothing was sent)",
  deposited: "cNGN received",
  processing: "Sending to your bank",
  refunding: "Refunding your cNGN",
  paid: "Paid to your bank",
  settled: "Paid to your bank",
  refunded: "Refunded to your wallet",
};

/** What the browser, the dashboard and MCP see. No API keys, no full account number. */
export function cashoutView(c: Cashout) {
  return {
    id: c.id,
    status: c.status,
    statusLabel: CASHOUT_LABEL[c.status],
    wallet: c.wallet,
    bank: { name: c.bank.name, accountLast4: c.bank.accountLast4, accountName: c.bank.accountName },
    amountCngn: c.amount,
    receiveNgn: c.receiveNgn,
    rate: c.rate,
    fees: c.fees,
    send: {
      token: TOKENS.CNGN.address,
      to: c.paycrest.receiveAddress,
      amount: c.paycrest.amountToTransfer,
      amountAtomic: parseUnits(c.paycrest.amountToTransfer, TOKENS.CNGN.decimals).toString(),
      validUntil: c.paycrest.validUntil,
      tx: c.tx,
    },
    depositTx: c.depositTx,
    depositTxUrl: c.depositTx ? explorerTx(c.depositTx) : undefined,
    paymentReference: c.paymentReference,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}
export type CashoutView = ReturnType<typeof cashoutView>;

async function load(ids: string[]): Promise<Cashout[]> {
  const out = await Promise.all(ids.map((id) => getCashout(id)));
  return out.filter((c): c is Cashout => !!c).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}
export const cashoutsForWallet = async (wallet: string) => load(await kv.getList(byWallet(wallet)));
export const allCashouts = async () => load(await kv.getList(ALL));

/** cNGN balance (display units) of a wallet. */
export async function cngnBalance(wallet: Address): Promise<string> {
  const raw = await publicClient.readContract({ address: TOKENS.CNGN.address, abi: erc20Abi, functionName: "balanceOf", args: [wallet] });
  return formatUnits(raw, TOKENS.CNGN.decimals);
}
