/**
 * Celo clients for the store agent wallet.
 * EVERY transaction the agent sends goes through `sendTagged`, which appends the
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

/**
 * One transaction at a time from the agent wallet, so concurrent orders
 * never fight over nonces.
 */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

/** Send a tagged transaction and wait for it to be mined. Throws if it reverts. */
export async function sendTagged(tx: { to: Address; data: Hex; value?: bigint }): Promise<Hex> {
  return serial(async () => {
    const wallet = agentWallet();
    const data = hasAttribution(tx.data) ? tx.data : concat([tx.data, attributionSuffix()]);
    const hash = await wallet.sendTransaction({ to: tx.to, data, value: tx.value ?? 0n });
    const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 90_000 });
    if (receipt.status !== "success") throw new Error(`Transaction reverted: ${hash}`);
    return hash;
  });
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
  return writeTagged({ address: token, abi: erc20Abi, functionName: "transfer", args: [to, amount] });
}

export const explorerTx = (hash: string) => `https://celoscan.io/tx/${hash}`;
export const explorerAddress = (addr: string) => `https://celoscan.io/address/${addr}`;
