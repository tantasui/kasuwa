/**
 * POST: create a cash-out (a Paycrest off-ramp order). The amount the wallet must send and
 * the calldata come back from the server, built from Paycrest's response.
 * GET ?wallet=0x…: that wallet's cash-outs.
 */
import { z } from "zod";
import { cashoutView, cashoutsForWallet, createCashout } from "@/lib/cashout";
import { isAddress } from "@/lib/config";
import { errorResponse, tooMany, withinLimit } from "@/lib/cashout-http";

export const dynamic = "force-dynamic";

const Body = z.object({
  reference: z.string().optional(),
  wallet: z.string(),
  storeSlug: z.string().max(80).optional(),
  institution: z.string().trim().min(3).max(20),
  accountIdentifier: z.string().trim(),
  accountName: z.string().trim().min(2).max(120),
  amountNgn: z.number().int(),
});

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  if (!(await withinLimit(req, "cashout-create", 10))) return tooMany();
  try {
    const { cashout, duplicate } = await createCashout(parsed.data);
    return Response.json({ ...cashoutView(cashout), duplicate }, { status: duplicate ? 200 : 201 });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function GET(req: Request) {
  const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
  if (!isAddress(wallet)) return Response.json({ error: "Invalid wallet." }, { status: 400 });
  const list = await cashoutsForWallet(wallet);
  return Response.json({ cashouts: list.slice(0, 20).map(cashoutView) });
}
