/** Seller-triggered retry of a stuck order (same rules as the retry_order MCP tool). */
import { canRetry, tokenFrom } from "@/lib/dashboard";
import { settleOrder } from "@/lib/settlement";
import { authStore, getOrder } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let store;
  try {
    store = await authStore(slug, await tokenFrom(req));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 401 });
  }
  const { orderId } = (await req.json().catch(() => ({}))) as { orderId?: string };
  const order = orderId ? await getOrder(orderId) : null;
  if (!order || order.storeSlug !== store.slug) return Response.json({ error: "No such order in this store." }, { status: 404 });
  if (!canRetry(order)) return Response.json({ error: `Order is ${order.status}; nothing to retry.` }, { status: 409 });
  const after = await settleOrder(order.id);
  return Response.json({ status: after.status, error: after.error });
}
