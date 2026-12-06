/** "New store" in the chat: forget this chat session's store so the seller can open another. */
import { SID_COOKIE, clearSellerSession, readCookie } from "@/lib/chat-guard";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const sid = readCookie(req, SID_COOKIE);
  if (sid) await clearSellerSession(sid);
  return Response.json({ ok: true });
}
