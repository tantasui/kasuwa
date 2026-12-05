/**
 * Per-person spend cap for agent buyers, keyed by the Self Agent ID nullifier.
 *
 * One human can run several agents, but they all carry the same nullifier, so they
 * share one rolling 24-hour budget. An open order holds its share of the budget
 * until it is paid or its 15-minute price lock runs out.
 */
import { formatUnits } from "viem";
import { config } from "./config";
import { kv } from "./db";
import { getOrder, type Order } from "./store";

const WINDOW_MS = 24 * 60 * 60_000;
const key = (humanId: string) => `human:${humanId}:orders`;

/** True while an order still holds (or has used) part of the buyer's budget. */
function counts(o: Order, now: number): boolean {
  if (now - Date.parse(o.createdAt) > WINDOW_MS) return false;
  if (o.status === "expired") return false;
  if (o.status === "awaiting_payment" && Date.parse(o.expiresAt) < now) return false;
  return true;
}

export interface HumanBudget {
  capUsdt: number;
  spentUsdt: number;
  remainingUsdt: number;
  /** Orders that count against the budget, newest first. */
  orders: { id: string; usdt: string; agent?: string; status: Order["status"] }[];
}

export async function humanBudget(humanId: string): Promise<HumanBudget> {
  const now = Date.now();
  const ids = await kv.getList(key(humanId));
  const orders = (await Promise.all(ids.map(getOrder))).filter((o): o is Order => !!o && counts(o, now));
  orders.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const spent = orders.reduce((sum, o) => sum + Number(formatUnits(BigInt(o.usdtAmount), 6)), 0);
  const cap = config.humanDailyMaxUsdt;
  return {
    capUsdt: cap,
    spentUsdt: round(spent),
    remainingUsdt: round(Math.max(0, cap - spent)),
    orders: orders.map((o) => ({
      id: o.id,
      usdt: formatUnits(BigInt(o.usdtAmount), 6),
      agent: o.agent?.address,
      status: o.status,
    })),
  };
}

export async function recordHumanOrder(humanId: string, orderId: string) {
  await kv.addToList(key(humanId), orderId);
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;
