import type { Metadata } from "next";
import SellerDashboard from "@/components/SellerDashboard";

export const metadata: Metadata = {
  title: "Seller dashboard · MyShop AI",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * The page itself is a shell: the admin token stays in the browser (from the
 * #token= fragment) and is sent to /api/dashboard in a header.
 */
export default async function DashboardPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <main className="wrap">
      <SellerDashboard slug={slug} />
    </main>
  );
}
