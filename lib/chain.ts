/**
 * Celo clients for the store agent wallet.
 * EVERY transaction MyShop AI sends (agent wallet or a deposit address) goes through
 * `sendTaggedFrom`, which appends the
 * ERC-8021 attribution suffix after the calldata. The suffix is invisible to the
 * called contract, but it is how the hackathon credits onchain activity.
 */
import {
  concat,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  http,
  type Abi,
  type Address,
  type Hex,
  type LocalAccount,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";
import { toDataSuffix, fromDataSuffix } from "@celo/attribution-tags";
import { config, requireAgentKey } from "./config";

export const publicClient = createPublicClient({ chain: celo, transport: http(config.rpcUrl) });

export function agentAccount() {
  return privateKeyToAccount(requireAgentKey());
}

export function agentWallet() {
  return createWalletClient({ account: agentAccount(), chain: celo, transport: http(config.rpcUrl) });
}

export function attributionSuffix(): Hex {
  return toDataSuffix(config.attributionCode) as Hex;
}

/** True if the calldata already ends in an ERC-8021 suffix (e.g. one Textile added). */
export function hasAttribution(data: Hex): boolean {
  try {
    return !!fromDataSuffix(data);
  } catch {
    return false;
  }
}

/** Calldata with our ERC-8021 suffix (kept as is if it already ends in one, e.g. Textile's). */
export function tagData(data: Hex): Hex {
  return hasAttribution(data) ? data : concat([data, attributionSuffix()]);
}

/**
 * One transaction at a time per sending address, so concurrent orders never
 * fight over nonces.
 */
const queues = new Map<string, Promise<unknown>>();
function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  queues.set(
    key,
    run.catch(() => undefined),
  );
  return run;
}

export interface FeeOptions {
  /** Celo fee abstraction: pay gas in this currency (an ADAPTER address for USD₮/USDC). */
  feeCurrency?: Address;
  gas?: bigint;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
}

/**
 * Send a tagged transaction from any local account and wait for it to be mined.
 * Every transaction MyShop AI sends goes through here. Throws if it reverts.
 */
export async function sendTaggedFrom(
  account: LocalAccount,
  tx: { to: Address; data: Hex; value?: bigint },
  fee: FeeOptions = {},
): Promise<Hex> {
  return serial(account.address, async () => {
    const wallet = createWalletClient({ account, chain: celo, transport: http(config.rpcUrl) });
    const hash = await wallet.sendTransaction({
      to: tx.to,
      data: tagData(tx.data),
      value: tx.value ?? 0n,
      ...(fee.feeCurrency ? { feeCurrency: fee.feeCurrency } : {}),
      ...(fee.gas ? { gas: fee.gas } : {}),
      ...(fee.maxFeePerGas ? { maxFeePerGas: fee.maxFeePerGas } : {}),
      ...(fee.maxPriorityFeePerGas ? { maxPriorityFeePerGas: fee.maxPriorityFeePerGas } : {}),
    } as Parameters<typeof wallet.sendTransaction>[0]);
    const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 90_000 });
    if (receipt.status !== "success") throw new Error(`Transaction reverted: ${hash}`);
    return hash;
  });
}

/** Send a tagged transaction from the agent wallet. */
export async function sendTagged(tx: { to: Address; data: Hex; value?: bigint }): Promise<Hex> {
  return sendTaggedFrom(agentAccount(), tx);
}

/** A tagged ERC-20 transfer, ready to send (exported so tests can check the tag). */
export function transferTx(token: Address, to: Address, amount: bigint): { to: Address; data: Hex } {
  return { to: token, data: tagData(encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] })) };
}

/** A tagged plain CELO transfer: the calldata is just our suffix. */
export function celoTransferTx(to: Address, value: bigint): { to: Address; data: Hex; value: bigint } {
  return { to, data: tagData("0x"), value };
}

export async function writeTagged(args: { address: Address; abi: Abi; functionName: string; args: unknown[] }) {
  const data = encodeFunctionData({ abi: args.abi, functionName: args.functionName, args: args.args } as never);
  return sendTagged({ to: args.address, data });
}

export async function erc20Balance(token: Address, owner: Address): Promise<bigint> {
  return publicClient.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] });
}

export async function erc20Allowance(token: Address, owner: Address, spender: Address): Promise<bigint> {
  return publicClient.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [owner, spender] });
}

export async function transferTagged(token: Address, to: Address, amount: bigint) {
  return sendTagged(transferTx(token, to, amount));
}

export const explorerTx = (hash: string) => `https://celoscan.io/tx/${hash}`;
export const explorerAddress = (addr: string) => `https://celoscan.io/address/${addr}`;
