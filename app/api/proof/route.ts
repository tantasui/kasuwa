import { getProof } from "@/lib/proof";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(await getProof(), {
    headers: { "cache-control": "public, max-age=60, s-maxage=60, stale-while-revalidate=60" },
  });
}
