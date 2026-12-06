/** Shared bits for the cash-out routes: error responses and a small per-IP rate limit. */
import { kv } from "./db";
import { clientIp } from "./chat-guard";
import { PaycrestError } from "./paycrest";

export function errorResponse(e: unknown): Response {
  if (e instanceof PaycrestError) {
    const status = e.status >= 400 && e.status < 600 ? e.status : 502;
    return Response.json({ error: e.message }, { status });
  }
  console.warn("[cashout]", (e as Error).message);
  return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}

/** False once this IP has made `max` calls named `name` in the current hour. */
export async function withinLimit(req: Request, name: string, max: number): Promise<boolean> {
  const hour = Math.floor(Date.now() / 3_600_000);
  return (await kv.incrBy(`rl:${name}:${clientIp(req)}:${hour}`, 1, 3600)) <= max;
}

export const tooMany = () => Response.json({ error: "Too many tries. Please wait a few minutes." }, { status: 429 });
