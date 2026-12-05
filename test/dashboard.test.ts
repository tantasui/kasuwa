import { describe, expect, it } from "vitest";
import "./fake-chain";
import { canRetry, dashboardData, dashboardLink } from "../lib/dashboard";
import { createStore, createOrder, getOrder, newOrderId, saveOrder } from "../lib/store";

describe("seller dashboard", () => {
  it("needs the store's own admin token and sums completed orders", async () => {
    const { store, adminToken } = await createStore({ name: "Dash Shop", ownerName: "Ada", payoutAddress: "0x13210950ef4e705390ae5d39f66f1E5a9c009AF4" });
    const other = await createStore({ name: "Other Shop", ownerName: "Bo", payoutAddress: "0x13210950ef4e705390ae5d39f66f1E5a9c009AF4" });
    const id = newOrderId();
    await createOrder({ storeSlug: store.slug, productId: "p", productName: "Tote", quantity: 1, totalNgn: 3000, usdtAmount: "2100000", channel: "web", buyer: { name: "Tunde", contact: "0801", address: "Yaba, Lagos" } }, id);
    const o = (await getOrder(id))!;
    o.status = "completed";
    o.payout = { txHash: `0x${"1".repeat(64)}`, cngnAmount: "3000000000" };
    await saveOrder(o);

    await expect(dashboardData(store.slug, "wrong")).rejects.toThrow(/admin token/);
    await expect(dashboardData(store.slug, other.adminToken)).rejects.toThrow(/admin token/);
    const d = await dashboardData(store.slug, adminToken);
    expect(d.nairaEarned).toBe(3000);
    expect(d.cngnReceived).toBe(3000);
    expect(d.orders[0].buyer.address).toBe("Yaba, Lagos");
    expect(d.orders[0].links.payout).toContain("celoscan.io/tx/");
  });

  it("puts the token in the URL fragment, which browsers never send to the server", () => {
    expect(dashboardLink("https://k.app", "shop", "tok")).toBe("https://k.app/dashboard/shop#token=tok");
  });

  it("retry is offered for failed orders and paid orders stuck 10+ minutes only", () => {
    const now = Date.now();
    const at = (min: number) => new Date(now - min * 60_000).toISOString();
    expect(canRetry({ status: "needs_attention", updatedAt: at(0) } as never, now)).toBe(true);
    expect(canRetry({ status: "paid", updatedAt: at(1) } as never, now)).toBe(false);
    expect(canRetry({ status: "paid", updatedAt: at(11) } as never, now)).toBe(true);
    expect(canRetry({ status: "completed", updatedAt: at(60) } as never, now)).toBe(false);
  });
});
