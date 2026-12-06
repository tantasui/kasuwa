import type { Metadata } from "next";
import CashoutFlow from "@/components/CashoutFlow";
import { paycrestEnabled } from "@/lib/paycrest";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Cash out to your bank · MyShop AI",
  description: "Send cNGN from your Celo wallet and receive naira in your Nigerian bank account.",
  robots: { index: false, follow: false },
};

export default async function CashoutPage({ searchParams }: { searchParams: Promise<{ id?: string; store?: string }> }) {
  const { id, store } = await searchParams;
  return (
    <main className="wrap cashout-wrap">
      <span className="pill">Paid out by Paycrest · Celo</span>
      <h1>Cash out to your bank</h1>
      <p className="lead">
        Your sales land in your wallet as cNGN. Send some to your Nigerian bank account here: pick the bank, check the name, and
        confirm from your wallet.
      </p>
      {paycrestEnabled() ? (
        <CashoutFlow initialId={id} storeSlug={store} />
      ) : (
        <div className="card" style={{ marginTop: 16 }}>
          Bank cash-out isn&apos;t switched on yet. Your cNGN is safe in your wallet.
        </div>
      )}
    </main>
  );
}
