/** NGN banks and wallets Paycrest can pay out to (public, cached for an hour). */
import { listInstitutions } from "@/lib/paycrest";
import { errorResponse } from "@/lib/cashout-http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const banks = await listInstitutions();
    return Response.json({ banks: banks.map(({ code, name }) => ({ code, name })) });
  } catch (e) {
    return errorResponse(e);
  }
}
