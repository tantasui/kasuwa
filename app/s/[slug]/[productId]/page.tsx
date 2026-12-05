import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatNgn, priceNgnInUsdt } from "@/lib/pricing";
import { getProduct, getStore, productKind } from "@/lib/store";
import CheckoutForm from "@/components/CheckoutForm";
import Stepper from "@/components/Stepper";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string; productId: string }> }): Promise<Metadata> {
  const { slug, productId } = await params;
  const [store, product] = await Promise.all([getStore(slug), getProduct(productId)]);
  if (!store || !product || product.storeSlug !== store.slug || !product.active) return { title: "Not found · MyShop AI" };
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
    openGraph: { title, description, url, type: "website", siteName: "MyShop AI" },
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
    <main className="wrap checkout">
      <div className="checkout-top">
        <a href={`/s/${store.slug}`} className="back">
          ← {store.name}
        </a>
        <Stepper at={0} />
      </div>
      <div className="checkout-grid">
        <div>
          <div className={`product-art${product.imageUrl ? "" : " no-image"}`}>
            {product.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={product.imageUrl} alt={product.name} />
            ) : (
              <div className="product-art-empty" aria-hidden="true">{product.name.trim().charAt(0).toUpperCase()}</div>
            )}
          </div>
          <div className="kicker">{store.name}</div>
          <h1 className="product-title">{product.name}</h1>
          {product.description && <p className="product-desc">{product.description}</p>}
          <dl className="facts">
            <div>
              <dt>Delivery</dt>
              <dd>{digital ? "Digital: yours on the order page right after you pay" : `Physical: ${store.ownerName} delivers to you`}</dd>
            </div>
            <div>
              <dt>Pay with</dt>
              <dd>USD₮ on Celo, from MiniPay, Valora, MetaMask or an exchange</dd>
            </div>
            {product.stock !== null && product.stock > 0 && (
              <div>
                <dt>In stock</dt>
                <dd>{product.stock} left</dd>
              </div>
            )}
          </dl>
        </div>

        <aside className="pay-card" aria-label="Checkout">
          <div className="pay-head">
            <span className="label">{soldOut ? "Sold out" : "Price"}</span>
            <span className="amount">{formatNgn(product.priceNgn)}</span>
            <span className="sub">
              {usdt ? `≈ ${usdt.usdtDisplay} USD₮ at today’s Textile FX rate` : "Paid in USD₮ on Celo"}
            </span>
          </div>
          <div className="pay-body">
            {soldOut ? (
              <p style={{ margin: 0 }}>Sold out. Ask {store.ownerName} when it’s back{store.contact ? `: ${store.contact}` : "."}</p>
            ) : (
              <>
                <h2 className="pay-title">{digital ? "Where should we send it?" : "Where should it go?"}</h2>
                <CheckoutForm productId={product.id} maxQty={product.stock ?? 20} digital={digital} />
                <p className="pay-note">
                  {store.ownerName} receives exactly {formatNgn(product.priceNgn)} in naira. You choose your wallet or
                  exchange on the next step.
                </p>
              </>
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}
