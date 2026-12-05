/**
 * Pay-by-address detection. The order page polls this every 5s while it waits.
 * Reads the order's deposit address balance; once enough USD₮ has arrived the
 * order is marked paid and settlement (sweep → Textile swap → cNGN payout) starts.
 */
import { after } from "next/server";
import { orderLinks } from "@/lib/checkout";
import { checkDeposit } from "@/lib/deposit";
import { settleOrder } from "@/lib/settlement";
import { buyerOrderView, getOrder } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const order = await getOrder(id);
  if (!order) return Response.json({ error: "Order not found" }, { status: 404 });
  try {
    const { order: fresh, newlyPaid } = await checkDeposit(id);
    if (newlyPaid) after(() => settleOrder(id).then(() => undefined));
    return Response.json({ ...(await buyerOrderView(fresh)), links: orderLinks(fresh) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[check]", (e as Error).message);
    return Response.json({ ...(await buyerOrderView(order)), links: orderLinks(order), checkError: "Could not read the deposit address right now" });
  }
}
