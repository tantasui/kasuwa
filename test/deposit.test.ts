import { beforeEach, describe, expect, it } from "vitest";
import { chainState, resetChain } from "./fake-chain";
import { allocateDeposit, checkDeposit, depositAccount } from "../lib/deposit";
import { kv } from "../lib/db";
import { getOrder } from "../lib/store";
import { makeOrder } from "./helpers";

const noScan = async () => ({ senders: ["0x00000000000000000000000000000000000000b0"], txHashes: ["0xdep"], total: 0n });
const balanceOf = async (a: string) => chainState.balances.get(a.toLowerCase()) ?? 0n;
const deps = { balanceOf, scan: noScan };

beforeEach(() => resetChain());

describe("deposit addresses", () => {
  it("never reuses an index, even under concurrency", async () => {
    const results = await Promise.all(Array.from({ length: 25 }, (_, i) => allocateDeposit(`ord_c${i}`)));
    const indexes = results.map((r) => r.index);
    const addresses = results.map((r) => r.address.toLowerCase());
    expect(new Set(indexes).size).toBe(25);
    expect(new Set(addresses).size).toBe(25);
    for (const r of results) expect(depositAccount(r.index).address).toBe(r.address);
  });

  it("gives two concurrent orders different addresses", async () => {
    const [a, b] = await Promise.all([makeOrder(), makeOrder()]);
    expect(a.deposit!.address).not.toBe(b.deposit!.address);
    expect(a.deposit!.fromBlock).toBe("1000");
  });

  it("skips addresses already assigned, even if the counter is lost", async () => {
    const before = await Promise.all([1, 2, 3].map((i) => allocateDeposit(`ord_first${i}`)));
    const saved = await kv.get<number>("deposit:next-index");
    await kv.del("deposit:next-index"); // simulate a counter reset
    const after = await allocateDeposit("ord_after_reset");
    expect(before.map((d) => d.address)).not.toContain(after.address);
    expect(await kv.get(`deposit:addr:${after.address.toLowerCase()}`)).toBe("ord_after_reset");
    for (const d of before) expect(await kv.get(`deposit:addr:${d.address.toLowerCase()}`)).toBe(`ord_first${before.indexOf(d) + 1}`);
    expect(after.index).toBeGreaterThan(saved ?? 0);
  });
});

describe("detecting a deposit", () => {
  it("marks an order paid within tolerance, exactly once under concurrent checks", async () => {
    const o = await makeOrder();
    chainState.balances.set(o.deposit!.address.toLowerCase(), 2_040_000n); // 2.9% short: accepted
    const results = await Promise.all(Array.from({ length: 6 }, () => checkDeposit(o.id, deps)));
    expect(results.filter((r) => r.newlyPaid)).toHaveLength(1);
    const after = (await getOrder(o.id))!;
    expect(after.status).toBe("paid");
    expect(after.payment).toMatchObject({ method: "deposit", amount: "2040000", payer: "0x00000000000000000000000000000000000000b0" });
    // Checking again later does nothing.
    expect((await checkDeposit(o.id, deps)).newlyPaid).toBe(false);
  });

  it("one deposit can't mark two orders paid", async () => {
    const a = await makeOrder();
    const b = await makeOrder();
    chainState.balances.set(a.deposit!.address.toLowerCase(), 2_100_000n);
    // Tamper: point order B at A's funded address. The address → order map still says A.
    const tampered = (await getOrder(b.id))!;
    tampered.deposit = { ...a.deposit! };
    await kv.set(`order:${b.id}`, tampered);
    await expect(checkDeposit(b.id, deps)).rejects.toThrow(/does not belong/);
    expect((await checkDeposit(a.id, deps)).newlyPaid).toBe(true);
    expect((await getOrder(b.id))!.status).toBe("awaiting_payment");
  });

  it("marks a short deposit underpaid and keeps watching", async () => {
    const o = await makeOrder();
    chainState.balances.set(o.deposit!.address.toLowerCase(), 1_500_000n);
    expect((await checkDeposit(o.id, deps)).newlyPaid).toBe(false);
    expect((await getOrder(o.id))!.status).toBe("underpaid");
    chainState.balances.set(o.deposit!.address.toLowerCase(), 2_100_000n); // buyer sends the rest
    expect((await checkDeposit(o.id, deps)).newlyPaid).toBe(true);
  });

  it("accepts a deposit after the price lock but not after the late window", async () => {
    const late = await makeOrder();
    const o = (await getOrder(late.id))!;
    o.expiresAt = new Date(Date.now() - 2 * 3_600_000).toISOString();
    o.status = "expired";
    await kv.set(`order:${o.id}`, o);
    chainState.balances.set(o.deposit!.address.toLowerCase(), 2_100_000n);
    expect((await checkDeposit(o.id, deps)).newlyPaid).toBe(true);

    const gone = await makeOrder();
    const g = (await getOrder(gone.id))!;
    g.expiresAt = new Date(Date.now() - 25 * 3_600_000).toISOString();
    await kv.set(`order:${g.id}`, g);
    chainState.balances.set(g.deposit!.address.toLowerCase(), 2_100_000n);
    expect((await checkDeposit(g.id, deps)).newlyPaid).toBe(false);
  });
});
