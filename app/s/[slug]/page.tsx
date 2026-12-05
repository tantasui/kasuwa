import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatNgn } from "@/lib/pricing";
import { getStore, listProducts, productKind } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const store = await getStore(slug);
  if (!store) return { title: "Store not found · MyShop AI" };
  const title = `${store.name} · MyShop AI`;
  const description = store.tagline || `A MyShop AI store by ${store.ownerName}. Pay in USD₮ on Celo; the seller is paid in naira.`;
  const url = `/s/${store.slug}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, type: "website", siteName: "MyShop AI" },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function StorePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const store = await getStore(slug);
  if (!store) notFound();
  const products = await listProducts(store);

  return (
    <main className="wrap">
      <span className="pill">Pays out in naira</span>
      <h1>{store.name}</h1>
      <p className="lead">{store.tagline || `A MyShop AI store by ${store.ownerName}.`}</p>
      {store.contact && <p className="small muted">Contact: {store.contact}</p>}

      <h2>Products</h2>
      {products.length === 0 ? (
        <p className="muted">Nothing listed yet.</p>
      ) : (
        <div className="grid">
          {products.map((p) => (
            <div className="card" key={p.id}>
              <a href={`/s/${store.slug}/${p.id}`}>
                {p.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="thumb" src={p.imageUrl} alt={p.name} />
                ) : (
                  <div className="thumb" />
                )}
                <div style={{ marginTop: 10, fontWeight: 600 }}>{p.name}</div>
                <div className="price">{formatNgn(p.priceNgn)}</div>
                <div className="small muted">{productKind(p) === "digital" ? "Digital · instant delivery" : "Physical · delivered by the seller"}</div>
                {p.stock !== null && <div className="small muted">{p.stock > 0 ? `${p.stock} left` : "Sold out"}</div>}
              </a>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
