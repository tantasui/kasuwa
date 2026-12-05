import { notFound } from "next/navigation";
import { formatNgn, priceNgnInUsdt } from "@/lib/pricing";
import { getProduct, getStore, productKind } from "@/lib/store";
import CheckoutForm from "@/components/CheckoutForm";

export const dynamic = "force-dynamic";

export default async function ProductPage({ params }: { params: Promise<{ slug: string; productId: string }> }) {
  const { slug, productId } = await params;
  const [store, product] = await Promise.all([getStore(slug), getProduct(productId)]);
  if (!store || !product || product.storeSlug !== store.slug || !product.active) notFound();
  const usdt = await priceNgnInUsdt(product.priceNgn).catch(() => null);
  const soldOut = product.stock !== null && product.stock <= 0;
  const digital = productKind(product) === "digital";

  return (
    <main className="wrap">
      <a href={`/s/${store.slug}`} className="small">
        ← {store.name}
      </a>
      <div className="row" style={{ marginTop: 12 }}>
        <div>
          {product.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="thumb" src={product.imageUrl} alt={product.name} />
          ) : (
            <div className="thumb" />
          )}
          <h1 style={{ fontSize: 32 }}>{product.name}</h1>
          <div className="price">{formatNgn(product.priceNgn)}</div>
          {usdt && <div className="small muted">≈ {usdt.usdtDisplay} USD₮ at today’s Textile FX rate</div>}
          <span className="pill" style={{ marginTop: 8 }}>
            {digital ? "Digital · you get it right after paying" : "Physical · the seller delivers"}
          </span>
          {product.description && <p>{product.description}</p>}
        </div>
        <div className="card">
          {soldOut ? (
            <p>Sold out.</p>
          ) : (
            <>
              <strong>Buy from anywhere</strong>
              <p className="small muted" style={{ marginTop: 4 }}>
                Pay in USD₮ with any Celo wallet (MiniPay, MetaMask, Valora). No gas needed. {store.ownerName} gets
                paid in naira.
              </p>
              <CheckoutForm productId={product.id} maxQty={product.stock ?? 20} digital={digital} />
            </>
          )}
        </div>
      </div>
    </main>
  );
}
