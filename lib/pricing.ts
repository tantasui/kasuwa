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
}

/** Shown when Textile can't quote: no live rate means no price and no order. */
export const NO_QUOTE_MESSAGE =
  "Live pricing from Textile FX isn't available right now, so we can't take orders at a fair rate. Please try again in a few minutes.";

/**
 * Throws when Textile FX can't give a live preview. There is deliberately no
 * fallback rate: a guessed rate could make a buyer underpay (settlement fails)
 * or overpay. Display callers catch and show the naira price only.
 */
export async function priceNgnInUsdt(totalNgn: number): Promise<UsdtPrice> {
  const cngnOut = parseUnits(String(totalNgn), TOKENS.CNGN.decimals);
  let base: bigint;
  try {
    const p = await previewQuote(TOKENS.USDT.address, TOKENS.CNGN.address, { buyAmount: cngnOut.toString() });
    if (p.status !== "preview" || !(BigInt(p.sellAmount) > 0n)) throw new Error(`no preview (status ${p.status})`);
    base = BigInt(p.sellAmount);
  } catch (e) {
    console.warn("[pricing] Textile preview failed:", (e as Error).message);
    throw new Error(NO_QUOTE_MESSAGE);
  }
  const withBuffer = (base * BigInt(10_000 + config.priceBufferBps) + 9_999n) / 10_000n;
  // Round up to the next whole cent so prices look clean.
  const cent = 10_000n;
  const usdtAmount = ((withBuffer + cent - 1n) / cent) * cent;
  const rate = totalNgn / Number(formatUnits(base, TOKENS.USDT.decimals));
  return { usdtAmount, usdtDisplay: formatUnits(usdtAmount, TOKENS.USDT.decimals), rate };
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
