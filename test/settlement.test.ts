import { beforeEach, describe, expect, it, vi } from "vitest";
import { chainState, resetChain, sent } from "./fake-chain";

const textile = vi.hoisted(() => ({ executeQuote: vi.fn(), requestFirmQuote: vi.fn(), receivedInTx: vi.fn() }));
vi.mock("../lib/textile", () => textile);

import { settleOrder } from "../lib/settlement";
import { agentAccount } from "../lib/chain";
import { getOrder, saveOrder } from "../lib/store";
import { TOKENS } from "../lib/config";
import { makeOrder } from "./helpers";

beforeEach(() => {
  resetChain();
  textile.requestFirmQuote.mockReset().mockResolvedValue({
    status: "quoted",
    rfqId: "rfq_1",
    claimToken: "c",
    quote: { takerPays: "2064474", buyAmount: "3000000000", expiresAt: new Date(Date.now() + 60_000).toISOString(), reactor: "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3" },
    transactions: { swap: { to: "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3", data: "0x", value: "0", chainId: 42220 } },
  });
  textile.executeQuote.mockReset().mockImplementation(async () => {
    chainState.balances.set(agentAccount().address.toLowerCase(), 0n);
    return { swapTx: "0xswap" };
  });
  textile.receivedInTx.mockReset().mockResolvedValue(3_000_000_000n);
});

async function paidOrder(method: "x402" | "deposit" = "x402") {
  const o = await makeOrder();
  const order = (await getOrder(o.id))!;
  order.status = "paid";
  order.payment = { method, amount: "2100000", paidAt: new Date().toISOString(), txHash: "0xpay" };
  await saveOrder(order);
  chainState.balances.set(agentAccount().address.toLowerCase(), 2_100_000n);
  return order;
}

describe("settleOrder is idempotent", () => {
  it("runs the swap and the payout once when called twice in a row", async () => {
    const o = await paidOrder();
    textile.executeQuote.mockImplementation(async () => {
      chainState.balances.set(agentAccount().address.toLowerCase(), 3_000_000_000n); // now holds the cNGN
      return { swapTx: "0xswap" };
    });
    const first = await settleOrder(o.id);
    const second = await settleOrder(o.id);
    expect(first.status).toBe("completed");
    expect(second.status).toBe("completed");
    expect(textile.executeQuote).toHaveBeenCalledTimes(1);
    const payouts = sent.filter((t) => t.to.toLowerCase() === TOKENS.CNGN.address.toLowerCase());
    expect(payouts).toHaveLength(1);
  });

  it("runs once when called concurrently", async () => {
    const o = await paidOrder();
    textile.executeQuote.mockImplementation(async () => {
      chainState.balances.set(agentAccount().address.toLowerCase(), 3_000_000_000n);
      return { swapTx: "0xswap" };
    });
    await Promise.all([settleOrder(o.id), settleOrder(o.id), settleOrder(o.id)]);
    expect(textile.executeQuote).toHaveBeenCalledTimes(1);
    expect(sent.filter((t) => t.to.toLowerCase() === TOKENS.CNGN.address.toLowerCase())).toHaveLength(1);
  });

  it("sweeps a deposit before converting, and only once", async () => {
    const o = await paidOrder("deposit");
    chainState.balances.set(o.deposit!.address.toLowerCase(), 2_100_000n);
    textile.executeQuote.mockImplementation(async () => {
      chainState.balances.set(agentAccount().address.toLowerCase(), 3_000_000_000n);
      return { swapTx: "0xswap" };
    });
    await settleOrder(o.id);
    await settleOrder(o.id);
    const sweeps = sent.filter((t) => t.from === o.deposit!.address);
    expect(sweeps).toHaveLength(1);
    expect((await getOrder(o.id))!.deposit!.sweepTx).toBeTruthy();
  });

  it("stops a late deposit that is more than 5% short at today's rate", async () => {
    const o = await paidOrder("deposit");
    const order = (await getOrder(o.id))!;
    order.expiresAt = new Date(Date.now() - 3_600_000).toISOString();
    order.payment!.amount = "1900000"; // quote now needs 2.064474
    await saveOrder(order);
    chainState.balances.set(o.deposit!.address.toLowerCase(), 1_900_000n);
    const after = await settleOrder(o.id);
    expect(after.status).toBe("needs_attention");
    expect(after.error).toMatch(/^late_payment_short/);
    expect(textile.executeQuote).not.toHaveBeenCalled();
  });
});
