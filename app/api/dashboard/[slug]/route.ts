/** Seller dashboard data. The admin token comes in the x-admin-token header, never the URL. */
import { dashboardData, tokenFrom } from "@/lib/dashboard";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  try {
    return Response.json(await dashboardData(slug, await tokenFrom(req)), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 401 });
  }
}
