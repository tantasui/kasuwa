/** cNGN balance of a wallet on Celo. */
import { getAddress } from "viem";
import { isAddress } from "@/lib/config";
import { cngnBalance } from "@/lib/cashout";
import { errorResponse } from "@/lib/cashout-http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
  if (!isAddress(wallet)) return Response.json({ error: "Invalid wallet." }, { status: 400 });
  try {
    return Response.json({ wallet: getAddress(wallet), cngn: await cngnBalance(getAddress(wallet)) });
  } catch (e) {
    return errorResponse(e);
  }
}
