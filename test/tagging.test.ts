import { beforeEach, describe, expect, it } from "vitest";
import { chainState, resetChain, sent } from "./fake-chain";
import { fromDataSuffix } from "@celo/attribution-tags";
import { celoTransferTx, transferTx } from "../lib/chain";
import { sweepDeposit } from "../lib/deposit";
import { TOKENS, USDT_FEE_ADAPTER } from "../lib/config";
import { getOrder, saveOrder } from "../lib/store";
import { makeOrder } from "./helpers";

const CODE = "celo_c5d76f6c4363";
const tagged = (data: string) => (fromDataSuffix(data as `0x${string}`) as { codes?: string[] } | null)?.codes?.includes(CODE);

beforeEach(() => resetChain());

describe("every new transaction type carries the ERC-8021 suffix", () => {
  it("token transfers and plain CELO transfers are built tagged", () => {
    expect(tagged(transferTx(TOKENS.USDT.address, "0x13210950ef4e705390ae5d39f66f1E5a9c009AF4", 1n).data)).toBe(true);
    expect(tagged(celoTransferTx("0x13210950ef4e705390ae5d39f66f1E5a9c009AF4", 1n).data)).toBe(true);
  });

  it("the sweep is one tagged USD₮ transfer, gas paid in USD₮ via the adapter", async () => {
    const o = await makeOrder();
    const order = (await getOrder(o.id))!;
    order.payment = { method: "deposit", amount: "2100000" };
    await saveOrder(order);
    chainState.balances.set(o.deposit!.address.toLowerCase(), 2_100_000n);
    await sweepDeposit(order);
    expect(sent).toHaveLength(1);
    const [tx] = sent;
    expect(tx.from).toBe(o.deposit!.address);
    expect(tx.to).toBe(TOKENS.USDT.address); // token address as the target, never the adapter
    expect(tx.feeCurrency).toBe(USDT_FEE_ADAPTER); // adapter only as feeCurrency
    expect(tagged(tx.data)).toBe(true);
    // Swept the balance minus the gas reserve (150k gas × 2× price, scaled 18 → 6 decimals).
    expect((await getOrder(o.id))!.deposit!.swept).toBe(String(2_100_000n - 2_700n));
  });

  it("falls back to a tagged CELO top-up, then a tagged full sweep", async () => {
    chainState.failFeeCurrency = true;
    const o = await makeOrder();
    const order = (await getOrder(o.id))!;
    chainState.balances.set(o.deposit!.address.toLowerCase(), 2_100_000n);
    await sweepDeposit(order);
    expect(sent).toHaveLength(2);
    const [topUp, sweep] = sent;
    expect(topUp.to).toBe(o.deposit!.address);
    expect(topUp.value).toBeGreaterThan(0n);
    expect(tagged(topUp.data)).toBe(true);
    expect(sweep.from).toBe(o.deposit!.address);
    expect(sweep.feeCurrency).toBeUndefined();
    expect(tagged(sweep.data)).toBe(true);
    expect((await getOrder(o.id))!.deposit!.swept).toBe("2100000");
  });
});
