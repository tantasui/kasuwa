import { describe, expect, it } from "vitest";
import "./fake-chain";
import { buildProof } from "../lib/proof";
import { transferTagged } from "../lib/chain";
import { TOKENS } from "../lib/config";
import { getOrder, saveOrder } from "../lib/store";
import { makeOrder } from "./helpers";

async function completed(test = false) {
  const o = await makeOrder({ deposit: undefined });
  const order = (await getOrder(o.id))!;
  const payout = await transferTagged(TOKENS.CNGN.address, "0x13210950ef4e705390ae5d39f66f1E5a9c009AF4", 3_000_000_000n);
  order.status = "completed";
  order.payment = { method: "x402", payer: `0x${"a".repeat(39)}${test ? "b" : "c"}`, amount: "2100000", txHash: `0x${"f".repeat(64)}` };
  order.payout = { txHash: payout, cngnAmount: "3000000000" };
  order.test = test;
  await saveOrder(order);
  return order;
}

describe("proof", () => {
  it("counts real orders, leaves test orders out, and decodes the attribution tag", async () => {
    const real = await completed();
    const test = await completed(true);
    const p = await buildProof();
    expect(p.totals.completedOrders).toBe(1);
    expect(p.totals.nairaPaid).toBe(3000);
    expect(p.totals.distinctBuyers).toBe(1);
    expect(p.recent.map((o) => o.id)).toEqual([real.id]);
    expect(p.recent.some((o) => o.id === test.id)).toBe(false);
    const payout = p.recent[0].txs.find((t) => t.kind === "payout")!;
    expect(payout.tagged).toBe(true);
    // a tx we can't read is "unknown", not "untagged"
    expect(p.recent[0].txs.find((t) => t.kind === "payment")!.tagged).toBeNull();
  });
});
