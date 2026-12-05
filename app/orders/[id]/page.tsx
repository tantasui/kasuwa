import { notFound } from "next/navigation";
import { buyerOrderView, getOrder, getStore } from "@/lib/store";
import { orderLinks } from "@/lib/checkout";
import OrderLive from "@/components/OrderLive";

export const dynamic = "force-dynamic";

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const order = await getOrder(id);
  if (!order) notFound();
  const store = await getStore(order.storeSlug);
  return (
    <main className="wrap">
      <a href={`/s/${order.storeSlug}`} className="small">
        ← {store?.name ?? "Store"}
      </a>
      <OrderLive
        initial={{ ...(await buyerOrderView(order)), links: orderLinks(order) }}
        storeName={store?.name ?? ""}
        sellerName={store?.ownerName ?? "the seller"}
      />
    </main>
  );
}
