import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeFunctionData, erc20Abi, parseUnits, type Hex } from "viem";
import { fromDataSuffix } from "@celo/attribution-tags";

// The webhook route answers first and applies the event in after(); run it inline here.
vi.mock("next/server", () => ({ after: (fn: () => unknown) => void fn() }));

import { TOKENS } from "../lib/config";
import { attributionSuffix } from "../lib/chain";
import {
  applyEvent,
  cashoutTransferTx,
  checkOrder,
  createCashout,
  getCashout,
  newCashoutId,
  statusEvent,
  type Cashout,
  type CashoutInput,
} from "../lib/cashout";
import { verifyPaycrestSignature, type PaycrestOrder } from "../lib/paycrest";
import { POST as webhook } from "../app/api/webhooks/paycrest/route";

const RECEIVE = "0x1111111111111111111111111111111111111111";
const SELLER = "0x13210950ef4e705390ae5d39f66f1E5a9c009AF4";
const SECRET = "test_secret_123";

/** A fake Paycrest: create returns amountToTransfer = amount + 28 (the CNGN/celo network fee). */
function fakePaycrest(over: Partial<PaycrestOrder["providerAccount"]> = {}, status = 201) {
  let n = 0;
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const ok = (data: unknown, code = 200) => new Response(JSON.stringify({ status: "success", message: "ok", data }), { status: code });
    if (u.endsWith("/institutions/NGN")) return ok([{ code: "OPAYNGPC", name: "OPay", type: "bank" }]);
    if (u.includes("/rates/celo/CNGN/")) return ok({ sell: { rate: "0.98", providerIds: ["etoMCRIY"] } });
    if (u.endsWith("/sender/orders") && init?.method === "POST") {
      if (status >= 400) return new Response(JSON.stringify({ status: "error", message: "Failed to validate payload", data: { field: "Amount", message: "too small" } }), { status });
      const body = JSON.parse(String(init.body));
      n++;
      return ok(
        {
          id: `pc-order-${n}`,
          status: "initiated",
          amount: body.amount,
          rate: "0.98",
          senderFee: "0",
          transactionFee: "28",
          reference: body.reference,
          providerAccount: {
            network: "celo",
            receiveAddress: RECEIVE,
            validUntil: new Date(Date.now() + 10 * 60_000).toISOString(),
            amountToTransfer: String(Number(body.amount) + 28),
            currency: "CNGN",
            ...over,
          },
        },
        201,
      );
    }
    return new Response("not found", { status: 404 });
  });
  return fetcher;
}

const input = (over: Partial<CashoutInput> = {}): CashoutInput => ({
  wallet: SELLER,
  institution: "OPAYNGPC",
  accountIdentifier: "8012345678",
  accountName: "ADA OKAFOR",
  amountNgn: 5000,
  ...over,
});

const createCalls = (f: ReturnType<typeof fakePaycrest>) => f.mock.calls.filter(([u, i]) => String(u).endsWith("/sender/orders") && i?.method === "POST");

afterEach(() => vi.unstubAllEnvs());

describe("cash-out calldata", () => {
  it("is an ERC-20 transfer of cNGN with our ERC-8021 attribution suffix", () => {
    const tx = cashoutTransferTx(RECEIVE, "5028");
    expect(tx.to).toBe(TOKENS.CNGN.address);
    expect(tx.data.endsWith(attributionSuffix().slice(2))).toBe(true);
    const decoded = fromDataSuffix(tx.data) as { codes?: string[] };
    expect(decoded.codes).toContain("celo_c5d76f6c4363");
    const call = decodeFunctionData({ abi: erc20Abi, data: tx.data as Hex });
    expect(call.functionName).toBe("transfer");
    expect(call.args).toEqual([RECEIVE, parseUnits("5028", 6)]);
  });

  it("handles fractional amounts at 6 decimals", () => {
    const call = decodeFunctionData({ abi: erc20Abi, data: cashoutTransferTx(RECEIVE, "1028.5").data });
    expect(call.args[1]).toBe(1_028_500_000n);
  });
});

describe("the amount comes from Paycrest, never the client", () => {
  it("sends amountToTransfer from the order response, ignoring anything the client adds", async () => {
    vi.stubEnv("PAYCREST_API_KEY", "pk_test");
    const fetcher = fakePaycrest();
    const sneaky = { ...input(), amountToTransfer: "1", send: { amount: "1" } } as unknown as CashoutInput;
    const { cashout } = await createCashout(sneaky, fetcher as never);
    expect(cashout.paycrest.amountToTransfer).toBe("5028");
    const call = decodeFunctionData({ abi: erc20Abi, data: cashout.tx.data });
    expect(call.args).toEqual([RECEIVE, parseUnits("5028", 6)]);
    // The request we sent Paycrest: CNGN on celo, NGN bank recipient, our id as reference, seller as refund address.
    const body = JSON.parse(String(createCalls(fetcher)[0][1]!.body));
    expect(body).toMatchObject({
      amount: "5000",
      source: { type: "crypto", currency: "CNGN", network: "celo", refundAddress: SELLER },
      destination: { type: "fiat", currency: "NGN", recipient: { institution: "OPAYNGPC", accountIdentifier: "8012345678", accountName: "ADA OKAFOR", memo: "MyShop AI payout" } },
      reference: cashout.id,
    });
    expect(cashout.receiveNgn).toBe(4900);
    expect(cashout.bank).toMatchObject({ name: "OPay", accountLast4: "5678" });
  });

  it("refuses a response with fees far above the amount, a memo, or another chain", () => {
    const base = { id: "x", status: "initiated", amount: "5000" };
    const pa = { receiveAddress: RECEIVE, validUntil: "2026-12-07T00:00:00Z", network: "celo", currency: "CNGN" };
    expect(() => checkOrder({ ...base, providerAccount: { ...pa, amountToTransfer: "9000" } }, 5000)).toThrow(/unexpectedly high/);
    expect(() => checkOrder({ ...base, providerAccount: { ...pa, amountToTransfer: "4000" } }, 5000)).toThrow(/unexpectedly high/);
    expect(() => checkOrder({ ...base, providerAccount: { ...pa, amountToTransfer: "5028", memo: "123" } }, 5000)).toThrow(/memo/);
    expect(() => checkOrder({ ...base, providerAccount: { ...pa, amountToTransfer: "5028", network: "base" } }, 5000)).toThrow(/Celo/);
    expect(checkOrder({ ...base, providerAccount: { ...pa, amountToTransfer: "5028" } }, 5000).amountToTransfer).toBe("5028");
  });

  it("validates the amount range and the account number before calling Paycrest", async () => {
    vi.stubEnv("PAYCREST_API_KEY", "pk_test");
    const fetcher = fakePaycrest();
    await expect(createCashout(input({ amountNgn: 999 }), fetcher as never)).rejects.toThrow(/between/);
    await expect(createCashout(input({ amountNgn: 50_001 }), fetcher as never)).rejects.toThrow(/between/);
    await expect(createCashout(input({ accountIdentifier: "08012345678" }), fetcher as never)).rejects.toThrow(/10 digits/);
    expect(createCalls(fetcher)).toHaveLength(0);
  });
});

describe("one Paycrest order per reference", () => {
  it("a repeated reference returns the same cash-out without a second order", async () => {
    vi.stubEnv("PAYCREST_API_KEY", "pk_test");
    const fetcher = fakePaycrest();
    const reference = newCashoutId();
    const first = await createCashout(input({ reference }), fetcher as never);
    const again = await createCashout(input({ reference, amountNgn: 20_000 }), fetcher as never);
    expect(first.duplicate).toBe(false);
    expect(again.duplicate).toBe(true);
    expect(again.cashout.id).toBe(reference);
    expect(again.cashout.paycrest.orderId).toBe(first.cashout.paycrest.orderId);
    expect(again.cashout.amount).toBe("5000");
    expect(createCalls(fetcher)).toHaveLength(1);
  });

  it("a failed create frees the reference so the seller can retry", async () => {
    vi.stubEnv("PAYCREST_API_KEY", "pk_test");
    const reference = newCashoutId();
    await expect(createCashout(input({ reference }), fakePaycrest({}, 400) as never)).rejects.toThrow(/too small/);
    expect(await getCashout(reference)).toBeNull();
    const ok = await createCashout(input({ reference }), fakePaycrest() as never);
    expect(ok.duplicate).toBe(false);
  });
});

describe("webhook signature", () => {
  const body = JSON.stringify({ event: "payment_order.validated", webhookVersion: "2", data: { id: "x" } });
  const sig = createHmac("sha256", SECRET).update(body).digest("hex");

  it("accepts the hex HMAC-SHA256 of the raw body", () => {
    expect(verifyPaycrestSignature(body, sig, SECRET)).toBe(true);
  });
  it("accepts an uppercase header with whitespace (trim + lowercase)", () => {
    expect(verifyPaycrestSignature(body, `  ${sig.toUpperCase()}\n`, SECRET)).toBe(true);
  });
  it("rejects a wrong signature, a changed body, a missing header or secret", () => {
    expect(verifyPaycrestSignature(body, "0".repeat(64), SECRET)).toBe(false);
    expect(verifyPaycrestSignature(body + " ", sig, SECRET)).toBe(false);
    expect(verifyPaycrestSignature(body, createHmac("sha256", "other").update(body).digest("hex"), SECRET)).toBe(false);
    expect(verifyPaycrestSignature(body, null, SECRET)).toBe(false);
    expect(verifyPaycrestSignature(body, sig, undefined)).toBe(false);
    expect(verifyPaycrestSignature(body, sig.slice(0, 32), SECRET)).toBe(false);
  });
});

describe("events", () => {
  const base = (): Cashout => ({
    id: newCashoutId(),
    wallet: SELLER,
    bank: { code: "OPAYNGPC", name: "OPay", accountLast4: "5678", accountName: "ADA" },
    amount: "5000",
    receiveNgn: 4900,
    rate: "0.98",
    fees: { sender: "0", transaction: "28" },
    paycrest: { orderId: "pc", receiveAddress: RECEIVE, amountToTransfer: "5028", validUntil: new Date().toISOString() },
    tx: cashoutTransferTx(RECEIVE, "5028"),
    status: "awaiting_deposit",
    events: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  it("branches on event, not data.status", () => {
    expect(applyEvent(base(), "payment_order.validated", { status: "settled", paymentReference: "TIMCW5AK69" }).cashout).toMatchObject({ status: "paid", paymentReference: "TIMCW5AK69" });
    // compliance_hold isn't a status change: data.status says pending, nothing moves.
    const held = applyEvent(base(), "payment_order.compliance_hold", { status: "pending" });
    expect(held.changed).toBe(false);
    expect(held.cashout.status).toBe("awaiting_deposit");
    expect(applyEvent(base(), "payment_order.unknown_thing", { status: "settled" }).changed).toBe(false);
  });

  it("maps every off-ramp event", () => {
    const at = (e: string) => applyEvent(base(), e).cashout.status;
    expect(at("payment_order.deposited")).toBe("deposited");
    expect(at("payment_order.pending")).toBe("processing");
    expect(at("payment_order.validated")).toBe("paid");
    expect(at("payment_order.settling")).toBe("paid");
    expect(at("payment_order.settled")).toBe("settled");
    expect(at("payment_order.refunding")).toBe("refunding");
    expect(at("payment_order.refunded")).toBe("refunded");
    expect(at("payment_order.expired")).toBe("expired");
  });

  it("never moves backwards on late or replayed events", () => {
    let c = applyEvent(base(), "payment_order.settled", { txHash: "0xabc" }).cashout;
    c = applyEvent(c, "payment_order.deposited").cashout;
    c = applyEvent(c, "payment_order.pending").cashout;
    expect(c.status).toBe("settled");
    expect(c.settleTx).toBe("0xabc");
    // A deposit after expiry is refunded: expired → refunded is forward.
    expect(applyEvent(applyEvent(base(), "payment_order.expired").cashout, "payment_order.refunded").cashout.status).toBe("refunded");
    // The same event twice is a no-op.
    const once = applyEvent(base(), "payment_order.deposited").cashout;
    expect(applyEvent(once, "payment_order.deposited").changed).toBe(false);
  });

  it("maps polled statuses to the same events", () => {
    expect(statusEvent("fulfilling")).toBe("payment_order.pending");
    expect(statusEvent("validated")).toBe("payment_order.validated");
    expect(statusEvent("initiated")).toBeNull();
    expect(statusEvent("compliance_hold")).toBeNull();
  });
});

describe("webhook route", () => {
  it("401s a bad signature, and applies a signed event to the matching cash-out", async () => {
    vi.stubEnv("PAYCREST_API_KEY", "pk_test");
    vi.stubEnv("PAYCREST_API_SECRET", SECRET);
    const { cashout } = await createCashout(input(), fakePaycrest() as never);
    const body = JSON.stringify({
      event: "payment_order.validated",
      webhookVersion: "2",
      data: { id: cashout.paycrest.orderId, status: "validated", reference: cashout.id, paymentReference: "NIP-123" },
    });
    const bad = await webhook(new Request("http://x/api/webhooks/paycrest", { method: "POST", body, headers: { "x-paycrest-signature": "f".repeat(64) } }));
    expect(bad.status).toBe(401);
    expect((await getCashout(cashout.id))!.status).toBe("awaiting_deposit");

    const sig = createHmac("sha256", SECRET).update(body).digest("hex").toUpperCase();
    const ok = await webhook(new Request("http://x/api/webhooks/paycrest", { method: "POST", body, headers: { "X-Paycrest-Signature": sig } }));
    expect(ok.status).toBe(200);
    await vi.waitFor(async () => expect((await getCashout(cashout.id))!.status).toBe("paid"));
    expect((await getCashout(cashout.id))!.paymentReference).toBe("NIP-123");
  });
});
