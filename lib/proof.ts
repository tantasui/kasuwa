/**
 * Public proof of real use: totals and recent orders with Celoscan links, and
 * whether each agent transaction carries our ERC-8021 attribution tag (decoded
 * from its calldata with @celo/attribution-tags). Orders flagged `test` are left out.
 * Computed at most once a minute; a tx found tagged is remembered (calldata never changes).
 */
import { fromDataSuffix } from "@celo/attribution-tags";
import type { Hex } from "viem";
import { config } from "./config";
import { agentAccount, explorerAddress, explorerTx, publicClient } from "./chain";
import { kv } from "./db";
import { allOrders } from "./tick";
import { getStore, type Order } from "./store";
import { PAID_CASHOUT, allCashouts } from "./cashout";

export interface ProofTx {
  kind: "payment" | "approval" | "swap" | "payout" | "sweep" | "top-up" | "refund" | "cash-out";
  hash: string;
  url: string;
  tagged: boolean | null;
}

export interface ProofOrder {
  id: string;
  store: string;
  item: string;
  naira: number;
  /** What the buyer paid, in USD₮ (display units). */
  usdt?: string;
  status: Order["status"];
  paidWith?: string;
  at: string;
  txs: ProofTx[];
}

export interface ProofCashout {
  id: string;
  naira: number;
  bank: string;
  at: string;
  /** The seller's cNGN transfer to Paycrest, tagged with our attribution code. */
  tx?: ProofTx;
}

export interface Proof {
  generatedAt: string;
  agent: { wallet: string; walletUrl: string; erc8004AgentId: string; erc8004Url?: string; attributionCode: string };
  totals: { nairaPaid: number; completedOrders: number; textileConversions: number; distinctBuyers: number; distinctSellers: number };
  recent: ProofOrder[];
  /** Sellers cashing cNGN out to Nigerian bank accounts through Paycrest. */
  cashouts: { nairaTotal: number; count: number; recent: ProofCashout[] };
}

const TTL_MS = 60_000;
let cache: { at: number; data: Proof } | undefined;

/** Does this tx's calldata end in an ERC-8021 suffix with our code? null = could not read it. */
export async function txTagged(hash: string): Promise<boolean | null> {
  const key = `txtag:${hash.toLowerCase()}`;
  if ((await kv.get<boolean>(key)) === true) return true;
  try {
    const tx = await publicClient.getTransaction({ hash: hash as Hex });
    let tagged = false;
    try {
      const decoded = fromDataSuffix(tx.input) as { codes?: string[] } | null;
      tagged = !!decoded?.codes?.includes(config.attributionCode);
    } catch {
      tagged = false;
    }
    if (tagged) await kv.set(key, true); // only cache the positive: a wrong config must not stick
    return tagged;
  } catch {
    return null;
  }
}

function orderTxs(o: Order): Omit<ProofTx, "tagged">[] {
  const out: Omit<ProofTx, "tagged">[] = [];
  const add = (kind: ProofTx["kind"], hash?: string) => hash?.startsWith("0x") && hash.length === 66 && out.push({ kind, hash, url: explorerTx(hash) });
  add("payment", o.payment?.txHash);
  add("top-up", o.deposit?.topUpTx);
  add("sweep", o.deposit?.sweepTx);
  add("approval", o.conversion?.approvalTx);
  add("swap", o.conversion?.swapTx);
  add("payout", o.payout?.txHash);
  for (const r of o.refunds ?? []) add("refund", r.txHash);
  for (const d of o.duplicatePayments ?? []) add("refund", d.refundTx);
  return out;
}

export async function buildProof(limit = 25): Promise<Proof> {
  const orders = (await allOrders()).filter((o) => !o.test);
  const completed = orders.filter((o) => o.status === "completed");
  const buyers = new Set<string>();
  const sellers = new Set<string>();
  for (const o of completed) {
    buyers.add((o.payment?.payer ?? o.buyer.contact ?? o.id).toLowerCase());
    const store = await getStore(o.storeSlug);
    if (store) sellers.add(store.payoutAddress.toLowerCase());
  }
  const withMoney = orders
    .filter((o) => o.payment?.txHash || o.payout || o.refunds?.some((r) => r.txHash))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, limit);
  const storeNames = new Map<string, string>();
  const recent: ProofOrder[] = [];
  for (const o of withMoney) {
    if (!storeNames.has(o.storeSlug)) storeNames.set(o.storeSlug, (await getStore(o.storeSlug))?.name ?? o.storeSlug);
    const txs = await Promise.all(orderTxs(o).map(async (t) => ({ ...t, tagged: await txTagged(t.hash) })));
    recent.push({
      id: o.id,
      store: storeNames.get(o.storeSlug)!,
      item: `${o.quantity} × ${o.productName}`,
      naira: o.totalNgn,
      usdt: String(Number(o.payment?.amount ?? o.usdtAmount) / 1e6),
      status: o.status,
      paidWith: o.payment?.method,
      at: o.payment?.paidAt ?? o.updatedAt,
      txs,
    });
  }
  const paidOut = (await allCashouts()).filter((c) => PAID_CASHOUT.includes(c.status));
  const cashoutRows: ProofCashout[] = await Promise.all(
    paidOut.slice(0, limit).map(async (c) => ({
      id: c.id,
      naira: c.receiveNgn,
      bank: c.bank.name,
      at: c.updatedAt,
      tx: c.depositTx ? { kind: "cash-out" as const, hash: c.depositTx, url: explorerTx(c.depositTx), tagged: await txTagged(c.depositTx) } : undefined,
    })),
  );
  const wallet = agentAccount().address;
  return {
    generatedAt: new Date().toISOString(),
    agent: {
      wallet,
      walletUrl: explorerAddress(wallet),
      erc8004AgentId: config.erc8004AgentId || "not registered",
      erc8004Url: config.erc8004AgentId ? `https://8004scan.io/agents/celo/${config.erc8004AgentId}` : undefined,
      attributionCode: config.attributionCode,
    },
    totals: {
      nairaPaid: completed.reduce((s, o) => s + o.totalNgn, 0),
      completedOrders: completed.length,
      textileConversions: orders.filter((o) => o.conversion?.swapTx).length,
      distinctBuyers: buyers.size,
      distinctSellers: sellers.size,
    },
    recent,
    cashouts: {
      nairaTotal: Math.round(paidOut.reduce((s, c) => s + c.receiveNgn, 0) * 100) / 100,
      count: paidOut.length,
      recent: cashoutRows,
    },
  };
}

/** The proof, recomputed at most once a minute. */
export async function getProof(): Promise<Proof> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.data;
  const data = await buildProof();
  cache = { at: Date.now(), data };
  return data;
}
