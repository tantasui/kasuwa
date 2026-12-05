/**
 * "My dashboard" from the seller chat: looks up this session's store server-side and
 * redirects to the dashboard with the token in the URL fragment (never sent to servers).
 */
import { config } from "@/lib/config";
import { dashboardLink } from "@/lib/dashboard";
import { SID_COOKIE, getSellerSession, readCookie } from "@/lib/chat-guard";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const sid = readCookie(req, SID_COOKIE);
  const s = sid ? await getSellerSession(sid) : null;
  if (!s) return Response.redirect(`${config.publicUrl}/#build`, 303);
  return new Response(null, {
    status: 303,
    headers: { location: dashboardLink(config.publicUrl, s.slug, s.token), "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}
