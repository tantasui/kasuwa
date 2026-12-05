/** Turnstile check before the first chat message: marks this browser's session as human for a day. */
import { SID_COOKIE, clientIp, markHuman, newSid, readCookie, sidCookie, verifyTurnstile } from "@/lib/chat-guard";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const { token } = ((await req.json().catch(() => ({}))) ?? {}) as { token?: string };
  if (typeof token !== "string" || !token || !(await verifyTurnstile(token, clientIp(req)))) {
    return Response.json({ ok: false, error: "The human check didn’t go through. Please try again." }, { status: 403 });
  }
  const sid = readCookie(req, SID_COOKIE) ?? newSid();
  await markHuman(sid);
  return Response.json({ ok: true }, { headers: { "set-cookie": sidCookie(sid) } });
}
