import type { Metadata } from "next";
import "./globals.css";
import { config } from "@/lib/config";

export const metadata: Metadata = {
  metadataBase: new URL(config.publicUrl),
  title: "Kasuwa — open a store in a chat, get paid in naira",
  description:
    "Storefronts that people and AI agents can buy from. Buyers pay USD₮ on Celo; sellers receive cNGN, converted on Textile FX.",
  openGraph: { siteName: "Kasuwa", type: "website" },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <nav className="nav">
          <a href="/" className="logo">
            kasuwa<span>.</span>
          </a>
          <span className="pill">Celo mainnet</span>
        </nav>
        {children}
        <div className="footer">
          Payments in USD₮ on Celo via x402 · converted to cNGN on Textile FX · every agent transaction tagged onchain
        </div>
      </body>
    </html>
  );
}
