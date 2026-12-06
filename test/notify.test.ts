import { afterEach, describe, expect, it, vi } from "vitest";
import "./fake-chain";
import { notifyBuyer, notifySeller, composeEmail } from "../lib/notify";
import { createStore, createOrder, newOrderId } from "../lib/store";

async function order(sellerEmail?: string, buyerEmail?: string) {
  const { store } = await createStore({ name: "Mail Shop", ownerName: "Ada", payoutAddress: "0x13210950ef4e705390ae5d39f66f1E5a9c009AF4", sellerEmail });
  return createOrder(
    { storeSlug: store.slug, productId: "p", productName: "Tote", quantity: 1, totalNgn: 3000, usdtAmount: "2100000", channel: "web", buyer: { name: "Tunde", contact: "0801", email: buyerEmail, address: "Yaba" } },
    newOrderId(),
  );
}

afterEach(() => vi.unstubAllEnvs());

describe("seller emails", () => {
  it("is a no-op without SENDBYTE_API_KEY / EMAIL_FROM", async () => {
    const fetcher = vi.fn();
    expect(await notifySeller("paid", await order("ada@example.com"), fetcher as never)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sends each event once per order, to the seller only", async () => {
    vi.stubEnv("SENDBYTE_API_KEY", "sk_test_x");
    vi.stubEnv("EMAIL_FROM", "MyShop AI <orders@example.com>");
    const fetcher = vi.fn(async () => new Response("{}", { status: 200 }));
    const o = await order("ada@example.com");
    expect(await notifySeller("paid", o, fetcher as never)).toBe(true);
    expect(await notifySeller("paid", o, fetcher as never)).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const body = JSON.parse((fetcher.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body.to).toEqual(["ada@example.com"]);
    expect(body.text).toContain("Yaba");
    expect(body.text).not.toMatch(/kas_[0-9a-f]+/); // never the admin token
    expect(body.html).toContain("Yaba");
    expect(body.idempotency_key).toBe(`${o.id}:paid`);
    expect((fetcher.mock.calls[0] as unknown as [string])[0]).toBe("https://api.sendbyte.africa/v1/emails");
  });

  it("skips stores without an email, and a SendByte failure never throws", async () => {
    vi.stubEnv("SENDBYTE_API_KEY", "sk_test_x");
    vi.stubEnv("EMAIL_FROM", "orders@example.com");
    const fetcher = vi.fn(async () => new Response("bad", { status: 500 }));
    expect(await notifySeller("paid", await order(), fetcher as never)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    await expect(notifySeller("payout", await order("ada@example.com"), fetcher as never)).resolves.toBe(false);
  });

  it("writes plain, useful subjects", async () => {
    const o = await order();
    expect(composeEmail("paid", o, "Mail Shop", "https://k/d").subject).toBe("New order: 1 × Tote (₦3,000)");
  });
});

describe("buyer emails", () => {
  it("sends the buyer a receipt once, separately from the seller's email", async () => {
    vi.stubEnv("SENDBYTE_API_KEY", "sk_test_x");
    vi.stubEnv("EMAIL_FROM", "MyShop AI <orders@example.com>");
    const fetcher = vi.fn(async () => new Response("{}", { status: 200 }));
    const o = await order("ada@example.com", "tunde@example.com");
    expect(await notifyBuyer("paid", o, fetcher as never)).toBe(true);
    expect(await notifyBuyer("paid", o, fetcher as never)).toBe(false);
    expect(await notifySeller("paid", o, fetcher as never)).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const buyerMail = JSON.parse((fetcher.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(buyerMail.to).toEqual(["tunde@example.com"]);
    expect(buyerMail.subject).toBe("Receipt: 1 × Tote from Mail Shop");
    expect(buyerMail.text).toContain(`/orders/${o.id}`);
    expect(buyerMail.idempotency_key).toBe(`${o.id}:paid:buyer`);
  });

  it("sends nothing to buyers without an email, and nothing on payout", async () => {
    vi.stubEnv("SENDBYTE_API_KEY", "sk_test_x");
    vi.stubEnv("EMAIL_FROM", "orders@example.com");
    const fetcher = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await notifyBuyer("paid", await order("ada@example.com"), fetcher as never)).toBe(false);
    expect(await notifyBuyer("payout", await order("ada@example.com", "t@example.com"), fetcher as never)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("web checkout", () => {
  it("refuses an order without a valid buyer email", async () => {
    const { POST } = await import("../app/api/orders/route");
    const res = await POST(
      new Request("https://myshopai.store/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ productId: "prd_x", name: "Tunde", contact: "0801", email: "not-an-email" }),
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/valid email/);
  });
});
