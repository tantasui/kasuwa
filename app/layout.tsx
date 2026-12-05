import type { Metadata } from "next";
import { Bricolage_Grotesque } from "next/font/google";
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

const display = Bricolage_Grotesque({ subsets: ["latin"], weight: ["600", "800"], variable: "--font-display", display: "swap" });

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={display.variable}>
      <body>
        <nav className="nav">
          <a href="/" className="logo">
            kasuwa<span>.</span>
          </a>
          <div className="nav-links">
            <a href="/proof">Proof</a>
            <span className="pill">Celo mainnet</span>
          </div>
        </nav>
        {children}
        <div className="footer">
          Payments in USD₮ on Celo via x402 · converted to cNGN on Textile FX · every agent transaction tagged onchain
        </div>
      </body>
    </html>
  );
}
