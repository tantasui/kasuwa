import { describe, expect, it, vi } from "vitest";

const textile = vi.hoisted(() => ({ previewQuote: vi.fn() }));
vi.mock("../lib/textile", async (orig) => ({ ...(await orig<typeof import("../lib/textile")>()), ...textile }));

import { NO_QUOTE_MESSAGE, priceNgnInUsdt } from "../lib/pricing";

const errorOf = (p: Promise<unknown>) => p.then(() => "no error", (e: Error) => e.message);

describe("pricing without Textile", () => {

  it("prices from the live Textile preview", async () => {
    textile.previewQuote.mockResolvedValue({ status: "preview", sellAmount: "2000000" });
    const p = await priceNgnInUsdt(3000);
    expect(Number(p.usdtDisplay)).toBeGreaterThanOrEqual(2);
  });

  it("refuses to price (no fallback rate) when Textile is unreachable", async () => {
    textile.previewQuote.mockImplementation(async () => { throw new Error("network down"); });
    expect(await errorOf(priceNgnInUsdt(3000))).toBe(NO_QUOTE_MESSAGE);
  });

  it("refuses when Textile returns no usable preview", async () => {
    textile.previewQuote.mockResolvedValue({ status: "unavailable", sellAmount: "0" });
    expect(await errorOf(priceNgnInUsdt(3000))).toBe(NO_QUOTE_MESSAGE);
  });

  it("an order can't be created without a live quote", async () => {
    textile.previewQuote.mockImplementation(async () => { throw new Error("network down"); });
    const { startCheckout } = await import("../lib/checkout");
    const { createStore, addProduct } = await import("../lib/store");
    const { store } = await createStore({ name: `NoQuote ${Date.now()}`, ownerName: "Ada", payoutAddress: "0x13210950ef4e705390ae5d39f66f1E5a9c009AF4" } as never);
    const product = await addProduct(store, { name: "Tote", priceNgn: 3000 } as never);
    expect(await errorOf(startCheckout({ productId: product.id, quantity: 1, channel: "web", buyer: {} } as never))).toBe(NO_QUOTE_MESSAGE);
  });
});
