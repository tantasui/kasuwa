/**
 * Set where a refund should go. The order link is the buyer's receipt, so holding
 * it is enough, but only while the order is open or a refund is waiting; once a
 * refund has been sent the address can't change.
 */
import { after } from "next/server";
import { setRefundAddress } from "@/lib/refund";
import { buyerOrderView } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { address?: string };
  try {
    const { order, retry } = await setRefundAddress(id, String(body.address ?? ""));
    if (retry) after(() => retry().then(() => undefined));
    return Response.json(await buyerOrderView(order));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
