/**
 * Offline stand-ins for viem's clients. Every transaction that would be broadcast
 * is recorded in `sent`, so tests can inspect calldata, fee currency and sender.
 */
import { vi } from "vitest";

export const sent: { from: string; to: string; data: string; value?: bigint; feeCurrency?: string; gas?: bigint }[] = [];
export const chainState = {
  blockNumber: 1_000n,
  balances: new Map<string, bigint>(), // lowercase address → USD₮ atomic
  gasPrice18: 9_000_000_000n,
  failFeeCurrency: false,
  /** lowercase address → nonce; ≥1000 looks like an exchange hot wallet */
  nonces: new Map<string, number>(),
};

let n = 0;
const sentByHash = new Map<string, { data: string }>();
export function resetChain() {
  sent.length = 0;
  chainState.balances.clear();
  chainState.failFeeCurrency = false;
  chainState.nonces.clear();
}

vi.mock("viem", async (orig) => {
  const real = await orig<typeof import("viem")>();
  const publicClient = {
    getBlockNumber: async () => chainState.blockNumber,
    getGasPrice: async () => 200_000_000_000n,
    request: async ({ method }: { method: string }) => (method === "eth_gasPrice" ? `0x${chainState.gasPrice18.toString(16)}` : "0x0"),
    readContract: async ({ functionName, args }: { functionName: string; args: [string] }) =>
      functionName === "balanceOf" ? (chainState.balances.get(args[0].toLowerCase()) ?? 0n) : 0n,
    waitForTransactionReceipt: async ({ hash }: { hash: string }) => ({ status: "success", transactionHash: hash, logs: [] }),
    getTransactionReceipt: async () => ({ logs: [] }),
    getLogs: async () => [],
    getCode: async () => undefined,
    getTransaction: async ({ hash }: { hash: string }) => {
      const tx = sentByHash.get(hash);
      if (!tx) throw new Error("not found");
      return { input: tx.data };
    },
    getTransactionCount: async ({ address }: { address: string }) => chainState.nonces.get(address.toLowerCase()) ?? 0,
  };
  return {
    ...real,
    createPublicClient: () => publicClient,
    createWalletClient: ({ account }: { account: { address: string } }) => ({
      sendTransaction: async (tx: { to: string; data: string; value?: bigint; feeCurrency?: string; gas?: bigint }) => {
        if (tx.feeCurrency && chainState.failFeeCurrency) throw new Error("fee currency rejected");
        sent.push({ from: account.address, ...tx });
        const hash = `0x${(++n).toString(16).padStart(64, "0")}`;
        sentByHash.set(hash, tx);
        return hash;
      },
    }),
  };
});
