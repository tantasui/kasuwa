/**
 * Paycrest webhooks. Verify X-Paycrest-Signature over the RAW body, answer 2xx at once,
 * and apply the event afterwards. Branch on `event`, not data.status.
 */
import { after } from "next/server";
import { handlePaycrestEvent } from "@/lib/cashout";
import { verifyPaycrestSignature } from "@/lib/paycrest";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyPaycrestSignature(raw, req.headers.get("x-paycrest-signature"), process.env.PAYCREST_API_SECRET)) {
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }
  let payload: { event?: string; data?: Record<string, unknown> };
  try {
    payload = JSON.parse(raw);
  } catch {
    return Response.json({ ok: true }); // signed but unreadable: accept so it isn't retried forever
  }
  const event = String(payload.event ?? "");
  const data = (payload.data ?? {}) as Parameters<typeof handlePaycrestEvent>[1];
  after(async () => {
    try {
      await handlePaycrestEvent(event, data);
    } catch (e) {
      console.warn("[paycrest webhook]", event, (e as Error).message);
    }
  });
  return Response.json({ ok: true });
}
