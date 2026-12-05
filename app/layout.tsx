import type { Metadata } from "next";
import { Bricolage_Grotesque, Varela_Round } from "next/font/google";
import Nav from "@/components/Nav";
import "./globals.css";
import { config } from "@/lib/config";

export const metadata: Metadata = {
  metadataBase: new URL(config.publicUrl),
  title: "MyShop AI — open a store in a chat, get paid in naira",
  description:
    "Storefronts that people and AI agents can buy from. Buyers pay USD₮ on Celo; sellers receive cNGN, converted on Textile FX.",
  openGraph: { siteName: "MyShop AI", type: "website" },
  twitter: { card: "summary_large_image" },
};

const display = Bricolage_Grotesque({ subsets: ["latin"], weight: ["600", "800"], variable: "--font-display", display: "swap" });
const body = Varela_Round({ subsets: ["latin"], weight: "400", variable: "--font-body", display: "swap" });

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body>
        <Nav />
        {children}
        <footer className="footer">
          <div className="footer-inner">
            <div>
              <a href="/" className="logo">
                MyShop<span> AI</span>
              </a>
              <p>Stores that take USD₮ from anywhere and pay sellers in naira.</p>
            </div>
            <ul className="footer-facts">
              <li><strong>Payments</strong>USD₮ on Celo, by x402 or straight transfer</li>
              <li><strong>Conversion</strong>USD₮ to cNGN on Textile FX</li>
              <li><strong>Receipts</strong>Every agent transaction tagged onchain. <a href="/proof">See them</a></li>
            </ul>
          </div>
        </footer>
      </body>
    </html>
  );
}
