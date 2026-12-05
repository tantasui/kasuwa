import { beforeEach, describe, expect, it, vi } from "vitest";
import { chainState, resetChain, sent } from "./fake-chain";

const textile = vi.hoisted(() => ({ executeQuote: vi.fn(), requestFirmQuote: vi.fn(), receivedInTx: vi.fn() }));
vi.mock("../lib/textile", () => textile);

import { fromDataSuffix } from "@celo/attribution-tags";
import { tick, nextRetryAt, MAX_SETTLE_ATTEMPTS } from "../lib/tick";
import { refundOrder, setRefundAddress } from "../lib/refund";
import { getOrder, saveOrder } from "../lib/store";
import { TOKENS } from "../lib/config";
import { makeOrder } from "./helpers";

const tagged = (data: string) =>
  (fromDataSuffix(data as `0x${string}`) as { codes?: string[] } | null)?.codes?.includes("celo_c5d76f6c4363");
const BUYER = "0x1111111111111111111111111111111111111111";

beforeEach(() => {
  resetChain();
  textile.requestFirmQuote.mockReset().mockRejectedValue(new Error("no quote"));
  textile.executeQuote.mockReset();
  textile.receivedInTx.mockReset();
});

describe("tick()", () => {
  it("parallel ticks: exactly one runs", async () => {
    const reports = await Promise.all([tick(), tick(), tick(), tick()]);
    expect(reports.filter((r) => r.ran)).toHaveLength(1);
    // the lock is released afterwards
    expect((await tick()).ran).toBe(true);
  });

  it("backs off 2, 5, 10, 20, 30 minutes", () => {
    const at = "2026-12-05T10:00:00.000Z";
    const mins = [1, 2, 3, 4, 5, 6].map((n) => (nextRetryAt({ updatedAt: at, settleAttempts: n }) - Date.parse(at)) / 60_000);
    expect(mins).toEqual([2, 5, 10, 20, 30, 30]);
  });

  it("refunds a stuck order after 6 failed attempts, tagged, to the x402 payer", async () => {
    const o = await makeOrder({ deposit: undefined });
    const order = (await getOrder(o.id))!;
    order.status = "needs_attention";
    order.settleAttempts = MAX_SETTLE_ATTEMPTS;
    order.payment = { method: "x402", payer: BUYER, amount: "2100000", txHash: "0xpay" };
    await saveOrder(order);
    const report = await tick();
    expect(report.refunded).toContain(o.id);
    const refund = sent.find((t) => t.to === TOKENS.USDT.address);
    expect(refund).toBeDefined();
    expect(tagged(refund!.data)).toBe(true);
    expect(refund!.data.toLowerCase()).toContain(BUYER.slice(2));
    expect((await getOrder(o.id))!.status).toBe("refunded");
  });

  it("does not refund before 6 attempts; retries when the backoff is due", async () => {
    const o = await makeOrder({ deposit: undefined });
    const order = (await getOrder(o.id))!;
    order.status = "needs_attention";
    order.settleAttempts = 1;
    order.payment = { method: "x402", payer: BUYER, amount: "2100000" };
    await saveOrder(order);
    const early = await tick(Date.now());
    expect(early.retried).not.toContain(o.id);
    const later = await tick(Date.now() + 3 * 60_000);
    expect(later.retried).toContain(o.id);
    expect(sent.filter((t) => t.to === TOKENS.USDT.address)).toHaveLength(0);
  });
});

describe("refunds", () => {
  it("never sends back to an exchange hot wallet: waits for an address, then sends it tagged", async () => {
    const o = await makeOrder();
    const order = (await getOrder(o.id))!;
    const hotWallet = "0x2222222222222222222222222222222222222222";
    chainState.nonces.set(hotWallet, 50_000);
    chainState.balances.set(o.deposit!.address.toLowerCase(), 2_100_000n);
    order.status = "needs_attention";
    order.payment = { method: "deposit", amount: "2100000", payer: hotWallet };
    order.deposit!.senders = [hotWallet];
    await saveOrder(order);

    const pending = await refundOrder(order, { reason: "test", full: true });
    expect(pending.status).toBe("refund_pending");
    // only the sweep went out, nothing to the hot wallet
    expect(sent.every((t) => !t.data.toLowerCase().includes(hotWallet.slice(2)))).toBe(true);

    const { retry } = await setRefundAddress(o.id, BUYER);
    const done = await retry!();
    expect(done.status).toBe("refunded");
    const refund = sent.at(-1)!;
    expect(refund.to).toBe(TOKENS.USDT.address);
    expect(refund.data.toLowerCase()).toContain(BUYER.slice(2));
    expect(tagged(refund.data)).toBe(true);
  });

  it("refunds a deposit back to a personal wallet that sent it", async () => {
    const o = await makeOrder();
    const order = (await getOrder(o.id))!;
    chainState.balances.set(o.deposit!.address.toLowerCase(), 2_100_000n);
    order.payment = { method: "deposit", amount: "2100000", payer: BUYER };
    order.deposit!.senders = [BUYER];
    await saveOrder(order);
    const after = await refundOrder(order, { reason: "test", full: true });
    expect(after.status).toBe("refunded");
    expect(after.refunds?.[0].to?.toLowerCase()).toBe(BUYER);
  });
});

describe("stray deposits", () => {
  it("a deposit to an order already paid by x402 is swept and sent back, tagged", async () => {
    const o = await makeOrder();
    const order = (await getOrder(o.id))!;
    order.status = "completed";
    order.payment = { method: "x402", payer: BUYER, amount: "2100000", txHash: `0x${"e".repeat(64)}` };
    await saveOrder(order);
    chainState.balances.set(o.deposit!.address.toLowerCase(), 2_100_000n);
    const report = await tick();
    expect(report.refunded).toContain(o.id);
    const after = (await getOrder(o.id))!;
    expect(after.status).toBe("completed"); // the order itself stands
    expect(after.deposit!.sweepTx).toBeDefined();
    const refund = sent.at(-1)!;
    expect(refund.data.toLowerCase()).toContain(BUYER.slice(2));
    expect(tagged(refund.data)).toBe(true);
    // next tick does nothing more
    const n = sent.length;
    await tick();
    expect(sent.length).toBe(n);
  });

  it("a short deposit never topped up is refunded after the 24h window", async () => {
    const o = await makeOrder({ refundAddress: BUYER });
    const order = (await getOrder(o.id))!;
    order.status = "underpaid";
    order.deposit!.received = "1000000";
    await saveOrder(order);
    chainState.balances.set(o.deposit!.address.toLowerCase(), 1_000_000n);
    const inWindow = await tick(Date.parse(order.expiresAt) + 60_000);
    expect(inWindow.refunded).not.toContain(o.id);
    const report = await tick(Date.parse(order.expiresAt) + 25 * 3_600_000);
    expect(report.refunded).toContain(o.id);
    const after = (await getOrder(o.id))!;
    expect(after.status).toBe("refunded");
    expect(after.refunds?.[0].to?.toLowerCase()).toBe(BUYER);
  });
});
