/**
 * The seller's dashboard data: what they earned, what to deliver, and the
 * onchain receipts. Authenticated with the store's admin token, which travels
 * in an `x-admin-token` header (never in a URL the server sees).
 */
import { explorerTx } from "./chain";
import { authStore, listOrders, type Order, type Store } from "./store";
import { cashoutView, cashoutsForWallet, refreshCashout } from "./cashout";

export const dashboardLink = (publicUrl: string, slug: string, adminToken: string) =>
  `${publicUrl}/dashboard/${slug}#token=${encodeURIComponent(adminToken)}`;

/** Orders a seller may push through settlement again: failed ones, or paid ones stuck for 10+ minutes. */
export function canRetry(o: Order, now = Date.now()): boolean {
  if (o.status === "needs_attention") return true;
  return ["paid", "converting", "paying_seller"].includes(o.status) && now - Date.parse(o.updatedAt) > 10 * 60_000;
}

export async function tokenFrom(req: Request): Promise<string> {
  const t = req.headers.get("x-admin-token");
  if (!t) throw new Error("Missing admin token.");
  return t;
}

export async function dashboardData(slug: string, adminToken: string) {
  const store: Store = await authStore(slug, adminToken);
  const orders = (await listOrders(store.slug)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const completed = orders.filter((o) => o.status === "completed");
  const count = (s: Order["status"][]) => orders.filter((o) => s.includes(o.status)).length;
  // Bank cash-outs from the store's payout wallet (Paycrest), newest first; refresh the open ones.
  const cashouts = await Promise.all((await cashoutsForWallet(store.payoutAddress)).slice(0, 10).map((c) => refreshCashout(c)));
  return {
    store: { slug: store.slug, name: store.name, payoutAddress: store.payoutAddress, sellerEmail: store.sellerEmail },
    nairaEarned: completed.reduce((s, o) => s + o.totalNgn, 0),
    cngnReceived: completed.reduce((s, o) => s + Number(o.payout?.cngnAmount ?? 0), 0),
    counts: {
      total: orders.length,
      completed: completed.length,
      inProgress: count(["paid", "converting", "paying_seller"]),
      needsAttention: count(["needs_attention"]),
      waiting: count(["awaiting_payment", "underpaid"]),
      refunded: count(["refunded", "refund_pending"]),
    },
    orders: orders.map((o) => ({
      id: o.id,
      createdAt: o.createdAt,
      status: o.status,
      item: `${o.quantity} × ${o.productName}`,
      kind: o.kind ?? "physical",
      naira: o.totalNgn,
      buyer: o.buyer,
      channel: o.channel,
      paidWith: o.payment?.method,
      test: !!o.test,
      error: o.error,
      canRetry: canRetry(o),
      links: {
        payment: o.payment?.txHash ? explorerTx(o.payment.txHash) : undefined,
        swap: o.conversion?.swapTx ? explorerTx(o.conversion.swapTx) : undefined,
        payout: o.payout ? explorerTx(o.payout.txHash) : undefined,
        refunds: (o.refunds ?? []).filter((r) => r.txHash).map((r) => explorerTx(r.txHash!)),
      },
      cngnPaid: o.payout ? Number(o.payout.cngnAmount) : undefined,
    })),
    cashouts: cashouts.map(cashoutView),
  };
}

export type DashboardData = Awaited<ReturnType<typeof dashboardData>>;
