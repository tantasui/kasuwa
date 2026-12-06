/** Public quote for the cash-out form: Paycrest's sell rate and network fee for an amount of cNGN. */
import { CASHOUT_MAX_NGN, CASHOUT_MIN_NGN } from "@/lib/cashout";
import { cngnToken, sellQuote } from "@/lib/paycrest";
import { errorResponse } from "@/lib/cashout-http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const amount = Number(new URL(req.url).searchParams.get("amount"));
  if (!Number.isInteger(amount) || amount < CASHOUT_MIN_NGN || amount > CASHOUT_MAX_NGN) {
    return Response.json({ error: `Enter a whole amount between ₦${CASHOUT_MIN_NGN.toLocaleString("en-NG")} and ₦${CASHOUT_MAX_NGN.toLocaleString("en-NG")}.` }, { status: 400 });
  }
  try {
    const [quote, token] = await Promise.all([sellQuote(amount), cngnToken()]);
    const rate = Number(quote.rate);
    const networkFee = Number(token.networkFee);
    return Response.json({
      amount,
      rate: quote.rate,
      receiveNgn: Math.floor(amount * rate * 100) / 100,
      networkFee,
      /** An estimate: the order's own amountToTransfer is what gets sent. */
      estimatedSend: amount + networkFee,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
