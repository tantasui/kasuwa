/** Resolve the account holder's name (Paycrest POST /v2/verify-account). null name = type it yourself. */
import { z } from "zod";
import { verifyAccount } from "@/lib/paycrest";
import { errorResponse, tooMany, withinLimit } from "@/lib/cashout-http";

export const dynamic = "force-dynamic";

const Body = z.object({
  institution: z.string().trim().min(3).max(20),
  accountIdentifier: z.string().trim().regex(/^\d{10}$/, "Nigerian account numbers are 10 digits."),
});

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  if (!(await withinLimit(req, "verify-account", 30))) return tooMany();
  try {
    const accountName = await verifyAccount(parsed.data.institution, parsed.data.accountIdentifier);
    return Response.json({ accountName });
  } catch (e) {
    return errorResponse(e);
  }
}
