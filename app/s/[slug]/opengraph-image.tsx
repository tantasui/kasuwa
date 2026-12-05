import { getStore, listProducts } from "@/lib/store";
import { OG_SIZE, shareCard } from "@/lib/og";

export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "MyShop AI store";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const store = await getStore(slug);
  if (!store) return shareCard({ eyebrow: "MyShop AI", title: "Store not found", footer: "myshopai.store" });
  const products = await listProducts(store);
  return shareCard({
    eyebrow: `A store by ${store.ownerName}`,
    title: store.name,
    subtitle: store.tagline || `${products.length} product${products.length === 1 ? "" : "s"}`,
    imageUrl: products.find((p) => p.imageUrl)?.imageUrl,
    footer: "Pay with USDT on Celo from any wallet or exchange · seller paid in naira",
  });
}
