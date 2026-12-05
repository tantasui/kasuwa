/**
 * Self-healing loop trigger for an external cron: POST with header
 * `x-cron-secret: $CRON_SECRET` (or `Authorization: Bearer $CRON_SECRET`).
 */
import { tick } from "@/lib/tick";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.get("x-cron-secret") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!secret || given !== secret) return Response.json({ error: "unauthorized" }, { status: 401 });
  return Response.json(await tick());
}
