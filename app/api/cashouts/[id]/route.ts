/** A cash-out's status. Asks Paycrest directly (at most every 5 s) in case a webhook was missed. */
import { cashoutView, getCashout, isCashoutId, refreshCashout } from "@/lib/cashout";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = isCashoutId(id) ? await getCashout(id) : null;
  if (!c) return Response.json({ error: "Cash-out not found." }, { status: 404 });
  return Response.json(cashoutView(await refreshCashout(c)));
}
