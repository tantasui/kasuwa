/**
 * Pay by address: every order gets its own USD₮ deposit address, derived from
 * DEPOSIT_MNEMONIC (kept apart from the agent key). A buyer can pay from any wallet
 * or exchange by sending USD₮ on Celo to it, without connecting to the site.
 *
 * Why one address per order (not unique amounts): exchanges deduct withdrawal fees
 * from the amount sent, so amounts can't identify a payment; an address can.
 *
 * Flow: checkDeposit() sees the balance → order paid → settleOrder() calls
 * sweepDeposit() (one tagged USD₮ transfer to the agent wallet, gas paid in USD₮
 * via Celo fee abstraction) → the usual Textile swap and cNGN payout.
 */
import { parseAbiItem, type Address, type Hex } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { USDT_FEE_ADAPTER, TOKENS, CHAIN_ID, config } from "./config";
import { agentAccount, celoTransferTx, erc20Balance, publicClient, sendTagged, sendTaggedFrom, transferTx } from "./chain";
import { kv, withLock } from "./db";
import { classifyDeposit, feeReserveUsdt } from "./money";
import { getOrder, saveOrder, type Order, type OrderDeposit } from "./store";

/** Gas for one fee-currency USD₮ transfer: ~115,501 measured on mainnet, plus headroom. */
const SWEEP_GAS_USDT_FEE = 150_000n;
/** Gas for the same transfer paid in CELO (~43,801 measured). */
const SWEEP_GAS_CELO = 70_000n;
const LOG_CHUNK = 2_000n;
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

export function depositsEnabled(): boolean {
  return !!config.depositMnemonic;
}

export function depositAccount(index: number) {
  if (!config.depositMnemonic) throw new Error("DEPOSIT_MNEMONIC is not set, so pay-by-address is off.");
  return mnemonicToAccount(config.depositMnemonic, { addressIndex: index });
}

/**
 * Reserve a fresh deposit address for an order. The index comes from an atomic
 * counter and is never reused; the address → order mapping is written once.
 */
export async function allocateDeposit(orderId: string): Promise<OrderDeposit> {
  // The address → order map is the source of truth: if the counter were ever lost,
  // already-used addresses are skipped rather than reused.
  let index = 0;
  let address: `0x${string}` | undefined;
  for (let tries = 0; tries < 1_000 && !address; tries++) {
    index = await kv.incr("deposit:next-index");
    const candidate = depositAccount(index).address;
    if (await kv.setNX(`deposit:addr:${candidate.toLowerCase()}`, orderId)) address = candidate;
  }
  if (!address) throw new Error("Could not find an unused deposit address.");
  let fromBlock: string | undefined;
  try {
    fromBlock = (await publicClient.getBlockNumber()).toString();
  } catch {
    /* scan falls back to a recent window */
  }
  return { address, index, fromBlock };
}

/** EIP-681 payment URI: wallets that understand it pre-fill token, chain, address and amount. */
export function depositUri(order: Pick<Order, "deposit" | "usdtAmount">): string | undefined {
  if (!order.deposit) return undefined;
  return `ethereum:${TOKENS.USDT.address}@${CHAIN_ID}/transfer?address=${order.deposit.address}&uint256=${order.usdtAmount}`;
}

/** Deposits are watched until the price lock plus LATE_DEPOSIT_HOURS. */
export function depositWindowOpen(order: Order, now = Date.now()): boolean {
  return now <= Date.parse(order.expiresAt) + config.lateDepositHours * 3_600_000;
}

const WATCHED: Order["status"][] = ["awaiting_payment", "underpaid", "expired"];

/** USD₮ Transfer logs into `to` since `fromBlock`, read in chunks the RPC accepts. */
export async function scanDepositTransfers(to: Address, fromBlock?: string) {
  const latest = await publicClient.getBlockNumber();
  let start = fromBlock ? BigInt(fromBlock) : latest > 100_000n ? latest - 100_000n : 0n;
  const senders: string[] = [];
  const txHashes: string[] = [];
  let total = 0n;
  while (start <= latest) {
    const end = start + LOG_CHUNK - 1n < latest ? start + LOG_CHUNK - 1n : latest;
    const logs = await publicClient.getLogs({
      address: TOKENS.USDT.address,
      event: TRANSFER,
      args: { to },
      fromBlock: start,
      toBlock: end,
    });
    for (const l of logs) {
      total += l.args.value ?? 0n;
      if (l.args.from && !senders.includes(l.args.from)) senders.push(l.args.from);
      if (l.transactionHash && !txHashes.includes(l.transactionHash)) txHashes.push(l.transactionHash);
    }
    start = end + 1n;
  }
  return { senders, txHashes, total };
}

export interface DepositCheck {
  order: Order;
  /** True only for the one call that moved the order to paid. */
  newlyPaid: boolean;
}

/**
 * Look at an order's deposit address and update the order. Safe to call from
 * many places at once: the transition to "paid" happens under a lock, and the
 * address must map back to this order, so one deposit can never pay two orders.
 */
export async function checkDeposit(orderId: string, deps = { balanceOf: depositBalance, scan: scanDepositTransfers }): Promise<DepositCheck> {
  const first = await getOrder(orderId);
  if (!first) throw new Error("Order not found");
  if (!first.deposit || !WATCHED.includes(first.status) || !depositWindowOpen(first)) {
    return { order: first, newlyPaid: false };
  }
  const result = await withLock(`pay:${orderId}`, 120, async (): Promise<DepositCheck> => {
    const order = (await getOrder(orderId))!;
    if (!order.deposit || !WATCHED.includes(order.status)) return { order, newlyPaid: false };
    const owner = await kv.get<string>(`deposit:addr:${order.deposit.address.toLowerCase()}`);
    if (owner !== order.id) throw new Error("Deposit address does not belong to this order.");

    const received = await deps.balanceOf(order.deposit.address);
    const state = classifyDeposit(received, BigInt(order.usdtAmount), config.depositToleranceBps);
    if (state.kind === "none") return { order, newlyPaid: false };

    if (state.kind === "underpaid") {
      if (order.status !== "underpaid" || order.deposit.received !== received.toString()) {
        order.status = "underpaid";
        order.deposit.received = received.toString();
        await saveOrder(order, `Deposit of ${fmt(received)} USD₮ is short by ${fmt(state.missing)} USD₮; still watching`);
      }
      return { order, newlyPaid: false };
    }

    // Paid (or overpaid; the excess is refunded after settlement).
    const scan = await deps.scan(order.deposit.address, order.deposit.fromBlock).catch(() => null);
    order.deposit.received = received.toString();
    if (scan) {
      order.deposit.senders = scan.senders;
      order.deposit.txHashes = scan.txHashes;
    }
    const paidAt = new Date().toISOString();
    order.status = "paid";
    order.payment = {
      method: "deposit",
      amount: received.toString(),
      payer: scan?.senders[0],
      txHash: scan?.txHashes[scan.txHashes.length - 1],
      paidAt,
    };
    const late = Date.parse(paidAt) > Date.parse(order.expiresAt);
    await saveOrder(
      order,
      `Buyer sent ${fmt(received)} USD₮ to the order's deposit address` +
        (state.kind === "overpaid" ? ` (${fmt(state.excess)} more than the price; the excess will be refunded)` : "") +
        (late ? " after the price lock; checking the current rate before converting" : ""),
    );
    return { order, newlyPaid: true };
  });
  return result ?? { order: (await getOrder(orderId))!, newlyPaid: false };
}

export async function depositBalance(address: Address): Promise<bigint> {
  return erc20Balance(TOKENS.USDT.address, address);
}

/**
 * Move the deposit to the agent wallet: ONE tagged USD₮ transfer from the deposit
 * address, gas paid in USD₮ through the fee adapter (so the address needs no CELO).
 * The transfer sends the balance minus the most the gas can cost; the unused part
 * of that reserve stays behind as dust. If fee abstraction fails, the agent sends a
 * tiny tagged CELO top-up and the deposit is swept in full, gas paid in CELO.
 */
export async function sweepDeposit(order: Order): Promise<Order> {
  if (!order.deposit) throw new Error("This order has no deposit address.");
  if (order.deposit.sweepTx) return order;
  const from = depositAccount(order.deposit.index);
  const to = agentAccount().address;
  const balance = await depositBalance(from.address);
  if (balance <= 0n) throw new Error("Deposit address holds no USD₮ to sweep.");

  try {
    const price18 = BigInt(
      (await publicClient.request({ method: "eth_gasPrice", params: [USDT_FEE_ADAPTER] } as never)) as Hex,
    );
    const maxFeePerGas = price18 * 2n;
    const reserve = feeReserveUsdt(SWEEP_GAS_USDT_FEE, maxFeePerGas);
    const amount = balance - reserve;
    if (amount <= 0n) throw new Error("Deposit too small to cover the sweep's gas.");
    const hash = await sendTaggedFrom(from, transferTx(TOKENS.USDT.address, to, amount), {
      feeCurrency: USDT_FEE_ADAPTER,
      gas: SWEEP_GAS_USDT_FEE,
      maxFeePerGas,
      maxPriorityFeePerGas: maxFeePerGas,
    });
    order.deposit.sweepTx = hash;
    order.deposit.swept = amount.toString();
    await saveOrder(order, `Moved ${fmt(amount)} USD₮ from the deposit address to the agent (gas paid in USD₮, tx ${hash})`);
    return order;
  } catch (e) {
    console.warn("[deposit] USD₮-gas sweep failed, falling back to a CELO top-up:", (e as Error).message);
  }

  // Fallback: top up a little CELO for gas, then sweep everything.
  const celoPrice = await publicClient.getGasPrice();
  const topUp = SWEEP_GAS_CELO * celoPrice * 2n;
  if (!order.deposit.topUpTx) {
    order.deposit.topUpTx = await sendTagged(celoTransferTx(from.address, topUp));
    await saveOrder(order, `Sent gas to the deposit address (tx ${order.deposit.topUpTx})`);
  }
  const hash = await sendTaggedFrom(from, transferTx(TOKENS.USDT.address, to, balance), {
    gas: SWEEP_GAS_CELO,
    maxFeePerGas: celoPrice * 2n,
  });
  order.deposit.sweepTx = hash;
  order.deposit.swept = balance.toString();
  await saveOrder(order, `Moved ${fmt(balance)} USD₮ from the deposit address to the agent (tx ${hash})`);
  return order;
}

const fmt = (v: bigint) => (Number(v) / 1e6).toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
