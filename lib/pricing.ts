/**
 * Sellers price in naira. Buyers pay in USD₮. This converts with Textile FX's
 * indicative price (exact-output: "how much USD₮ buys exactly ₦X of cNGN"),
 * plus a small buffer so the firm quote at settlement still fits.
 */
import { formatUnits, parseUnits } from "viem";
import { MIN_ORDER_USDT, TOKENS, config } from "./config";
import { previewQuote } from "./textile";

export interface UsdtPrice {
  /** USD₮ atomic units the buyer pays (6 decimals). */
  usdtAmount: bigint;
  usdtDisplay: string;
  /** NGN per 1 USD₮ implied by the quote, before buffer. */
  rate: number;
  source: "textile" | "fallback";
}

export async function priceNgnInUsdt(totalNgn: number): Promise<UsdtPrice> {
  const cngnOut = parseUnits(String(totalNgn), TOKENS.CNGN.decimals);
  let base: bigint | null = null;
  let source: UsdtPrice["source"] = "textile";
  try {
    const p = await previewQuote(TOKENS.USDT.address, TOKENS.CNGN.address, { buyAmount: cngnOut.toString() });
    if (p.status === "preview" && BigInt(p.sellAmount) > 0n) base = BigInt(p.sellAmount);
  } catch (e) {
    console.warn("[pricing] Textile preview failed, using fallback rate:", (e as Error).message);
  }
  if (base === null) {
    source = "fallback";
    base = parseUnits((totalNgn / config.fallbackNgnPerUsdt).toFixed(6), TOKENS.USDT.decimals);
  }
  const withBuffer = (base * BigInt(10_000 + config.priceBufferBps) + 9_999n) / 10_000n;
  // Round up to the next whole cent so prices look clean.
  const cent = 10_000n;
  const usdtAmount = ((withBuffer + cent - 1n) / cent) * cent;
  const rate = totalNgn / Number(formatUnits(base, TOKENS.USDT.decimals));
  return { usdtAmount, usdtDisplay: formatUnits(usdtAmount, TOKENS.USDT.decimals), rate, source };
}

export function assertMinimum(price: UsdtPrice) {
  if (Number(price.usdtDisplay) < MIN_ORDER_USDT) {
    throw new Error(
      `Order too small: Textile FX needs at least ~$1 per conversion. This order is ${price.usdtDisplay} USD₮. ` +
        `Increase quantity or price.`,
    );
  }
}

export const formatNgn = (n: number) => `₦${n.toLocaleString("en-NG")}`;
