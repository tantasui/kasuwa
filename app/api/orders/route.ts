/** Web checkout: create an order (price locked for 15 min). Payment happens at /api/orders/[id]/pay. */
import { z } from "zod";
import { describeOrder, startCheckout } from "@/lib/checkout";

export const dynamic = "force-dynamic";

const Body = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(1).max(100).default(1),
  name: z.string().min(1).max(80),
  contact: z.string().min(3).max(120),
  email: z.string().trim().email("Please enter a valid email address"),
  address: z.string().max(300).optional(),
  note: z.string().max(300).optional(),
  refundAddress: z.string().regex(/^0x[0-9a-fA-F]{40}$/, "Refund address must be a 0x… Celo address").optional(),
});

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const b = parsed.data;
  try {
    const { order } = await startCheckout({
      productId: b.productId,
      quantity: b.quantity,
      buyer: { name: b.name, contact: b.contact, email: b.email, address: b.address, note: b.note },
      channel: "web",
      refundAddress: b.refundAddress,
    });
    return Response.json(describeOrder(order), { status: 201 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
