/** The browser reports the seller's transfer; we check it on-chain before recording it. */
import { cashoutView, getCashout, isCashoutId, recordDeposit } from "@/lib/cashout";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = isCashoutId(id) ? await getCashout(id) : null;
  if (!c) return Response.json({ error: "Cash-out not found." }, { status: 404 });
  const { txHash } = ((await req.json().catch(() => ({}))) ?? {}) as { txHash?: string };
  const r = await recordDeposit(c, String(txHash ?? ""));
  if (!r.ok) return Response.json({ error: r.error, pending: !!r.pending }, { status: r.pending ? 202 : 400 });
  return Response.json(cashoutView(r.cashout));
}
