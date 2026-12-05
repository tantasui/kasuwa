/**
 * Next.js calls register() once per server start. On a long-lived server
 * (Brimble/Render web services) this runs the self-healing tick every 60s
 * when ENABLE_INTERNAL_TICKER=true. The tick's KV lock keeps several instances
 * from ticking at once.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.ENABLE_INTERNAL_TICKER !== "true") return;
  const { tick } = await import("./lib/tick");
  const g = globalThis as unknown as { __kasuwaTicker?: ReturnType<typeof setInterval> };
  if (g.__kasuwaTicker) return;
  const run = () =>
    tick()
      .then((r) => {
        if (r.paid.length || r.retried.length || r.refunded.length || r.errors.length) {
          console.log(`[tick] paid=${r.paid.join(",")} retried=${r.retried.join(",")} refunded=${r.refunded.join(",")} errors=${r.errors.length}`);
        }
      })
      .catch((e) => console.error("[tick] failed:", (e as Error).message));
  g.__kasuwaTicker = setInterval(run, 60_000);
  setTimeout(run, 10_000);
  console.log("[tick] internal ticker on (every 60s)");
}
