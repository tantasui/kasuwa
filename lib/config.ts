import { getAddress, type Address } from "viem";

/** Celo mainnet only — the hackathon counts nothing else. */
export const CHAIN_ID = 42220;
export const NETWORK = "eip155:42220" as const;

export const TOKENS = {
  // USD₮ on Celo: 6 decimals. EIP-712 domain name is "Tether USD", version "1".
  // (Never use the 18-decimal fee-currency adapter 0x0E2A…6f72 as a token address.)
  USDT: {
    address: getAddress("0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e"),
    decimals: 6,
    eip712: { name: "Tether USD", version: "1" },
  },
  // cNGN on Celo: 6 decimals.
  CNGN: {
    address: getAddress("0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f"),
    decimals: 6,
  },
} as const;

/**
 * USD₮ fee-currency ADAPTER for Celo fee abstraction (CIP-64). Valid ONLY as a
 * transaction's `feeCurrency` (gas paid in USD₮); never as a token address.
 * Source: Celopedia builder-guide "Allowed Fee Currencies", fee-abstraction skill.
 */
export const USDT_FEE_ADAPTER = getAddress("0x0E2A3e05bc9A16F5292A6170456A710cb89C6f72");

/** Textile FX reactor on Celo (sell-token approvals go here; `quote.reactor` wins if it differs). */
export const TEXTILE_REACTOR = getAddress("0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3");
export const TEXTILE_API = "https://api.textilecredit.com/v2";

/** ERC-8004 Identity Registry on Celo mainnet. */
export const ERC8004_IDENTITY_REGISTRY = getAddress("0x8004A169FB4a3325136EB29fA0ceB6D2e539a432");

export const X402_FACILITATOR_URL = process.env.X402_FACILITATOR_URL?.trim() || "https://api.x402.celo.org";

function env(name: string, fallback = ""): string {
  return process.env[name]?.trim() || fallback;
}

export const config = {
  publicUrl: env("PUBLIC_URL", "http://localhost:3000").replace(/\/$/, ""),
  rpcUrl: env("CELO_RPC_URL", "https://forno.celo.org"),
  agentPrivateKey: env("AGENT_PRIVATE_KEY") as `0x${string}` | "",
  attributionCode: env("ATTRIBUTION_CODE", "celo_test1234"),
  x402ApiKey: env("X402_API_KEY"),
  textileApiKey: env("TEXTILE_API_KEY"),
  priceBufferBps: Number(env("PRICE_BUFFER_BPS", "150")),
  fallbackNgnPerUsdt: Number(env("FALLBACK_NGN_PER_USDT", "1600")),
  unverifiedAgentMaxUsdt: Number(env("UNVERIFIED_AGENT_MAX_USDT", "0")),
  /** Per-person spend cap (USD₮, rolling 24h), shared by every agent the same human runs. */
  humanDailyMaxUsdt: Number(env("SELF_HUMAN_DAILY_MAX_USDT", "20")),
  /** Max agents one human may run against this store. Must be ≥1: 0 disables the sybil check and the nullifier. */
  selfSybilLimit: Math.max(1, Number(env("SELF_SYBIL_LIMIT", "3"))),
  selfNetwork: (env("SELF_NETWORK", "mainnet") === "testnet" ? "testnet" : "mainnet") as "mainnet" | "testnet",
  erc8004AgentId: env("ERC8004_AGENT_ID"),
  /** HD mnemonic for per-order deposit addresses. Separate from the agent key. */
  depositMnemonic: env("DEPOSIT_MNEMONIC"),
  /** Accept deposits this far below the price (exchanges take withdrawal fees out of the amount). */
  depositToleranceBps: Number(env("DEPOSIT_TOLERANCE_BPS", "300")),
  /** How long after the price lock a deposit is still accepted. */
  lateDepositHours: Number(env("LATE_DEPOSIT_HOURS", "24")),
};

export function requireAgentKey(): `0x${string}` {
  if (!config.agentPrivateKey) {
    throw new Error("AGENT_PRIVATE_KEY is not set. Run `npm run wallet` to make one and put it in your env.");
  }
  return config.agentPrivateKey as `0x${string}`;
}

/** Minimum Textile notional on mainnet is $1; keep a margin. */
export const MIN_ORDER_USDT = 1.05;

export function isAddress(a: string): a is Address {
  return /^0x[0-9a-fA-F]{40}$/.test(a);
}
