import { getProduct, getStore, productKind } from "@/lib/store";
import { OG_SIZE, ngnText, shareCard } from "@/lib/og";

export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "MyShop AI product";

export default async function Image({ params }: { params: Promise<{ slug: string; productId: string }> }) {
  const { slug, productId } = await params;
  const [store, product] = await Promise.all([getStore(slug), getProduct(productId)]);
  if (!store || !product || product.storeSlug !== store.slug) {
    return shareCard({ eyebrow: "MyShop AI", title: "Product not found", footer: "myshopai.store" });
  }
  return shareCard({
    eyebrow: store.name,
    title: product.name,
    subtitle: productKind(product) === "digital" ? "Digital · delivered right after you pay" : "Delivered by the seller",
    price: ngnText(product.priceNgn),
    imageUrl: product.imageUrl,
    footer: "Pay with USDT on Celo from any wallet or exchange · seller paid in naira",
  });
}
