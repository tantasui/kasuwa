import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatNgn, priceNgnInUsdt } from "@/lib/pricing";
import { getProduct, getStore, productKind } from "@/lib/store";
import CheckoutForm from "@/components/CheckoutForm";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string; productId: string }> }): Promise<Metadata> {
  const { slug, productId } = await params;
  const [store, product] = await Promise.all([getStore(slug), getProduct(productId)]);
  if (!store || !product || product.storeSlug !== store.slug || !product.active) return { title: "Not found · Kasuwa" };
  const title = `${product.name} · ${formatNgn(product.priceNgn)} · ${store.name}`;
  const description =
    (product.description ? `${product.description.slice(0, 150)} · ` : "") +
    (productKind(product) === "digital" ? "Digital, delivered right after you pay." : "Delivered by the seller.") +
    " Pay in USD₮ on Celo from any wallet or exchange.";
  const url = `/s/${store.slug}/${product.id}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, type: "website", siteName: "Kasuwa" },
    twitter: { card: "summary_large_image", title, description },
  };
}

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
      <div className="row" style={{ marginTop: 12, alignItems: "start" }}>
        <div>
          {product.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="thumb" src={product.imageUrl} alt={product.name} style={{ aspectRatio: "1 / 1", borderRadius: 20 }} />
          ) : (
            <div className="thumb" style={{ aspectRatio: "1 / 1", borderRadius: 20 }} />
          )}
        </div>
        <div>
          <div className="small muted">
            {store.name} · {digital ? "Digital, yours right after paying" : `Physical, delivered by ${store.ownerName}`}
          </div>
          <h1 className="product-title">{product.name}</h1>
          <div className="price-big">{formatNgn(product.priceNgn)}</div>
          {usdt && <div className="small muted">≈ {usdt.usdtDisplay} USD₮ at today’s Textile FX rate</div>}
          {product.description && <p style={{ margin: "16px 0 20px" }}>{product.description}</p>}
          {product.stock !== null && product.stock > 0 && <p className="small muted">{product.stock} left</p>}

          <div className="card buy-card" style={{ marginTop: 16 }}>
            <div className="band" aria-hidden="true" />
            <div className="inner">
              {soldOut ? (
                <p style={{ margin: 0 }}>Sold out. Ask {store.ownerName} when it’s back{store.contact ? `: ${store.contact}` : "."}</p>
              ) : (
                <>
                  <div className="summary">
                    <span>You pay</span>
                    <span className="total">{usdt ? `≈ ${usdt.usdtDisplay} USD₮` : "USD₮ on Celo"}</span>
                    <span className="muted">{store.ownerName} receives</span>
                    <span className="muted">{formatNgn(product.priceNgn)} in naira</span>
                  </div>
                  <p className="small muted" style={{ margin: "10px 0 0" }}>
                    Pay from any Celo wallet (MiniPay, Valora, MetaMask) with no gas, or send USD₮ from an exchange. You
                    choose on the next page.
                  </p>
                  <CheckoutForm productId={product.id} maxQty={product.stock ?? 20} digital={digital} />
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
