/**
 * Register the MyShopAI store agent on ERC-8004 (Celo mainnet) from the agent wallet.
 * The registration file is embedded as a data: URI (content-addressed, no IPFS needed).
 * The transaction carries the attribution tag.
 *
 *   npm run register-agent
 * Then put the printed agent id in your env as ERC8004_AGENT_ID.
 */
import "./env";
import { decodeEventLog, parseAbi } from "viem";
import { ERC8004_IDENTITY_REGISTRY, config } from "../lib/config";
import { agentAccount, publicClient, writeTagged } from "../lib/chain";

const abi = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

async function main() {
  const me = agentAccount().address;
  if (config.publicUrl.includes("localhost")) {
    throw new Error("Set PUBLIC_URL to your deployed URL first — it goes into the agent's public registration.");
  }
  const registration = {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: "MyShopAI",
    description:
      "MyShopAI opens online stores for small sellers from a chat and sells to people and AI agents. Buyers pay USD₮ on " +
      "Celo over x402; the agent converts to cNGN on Textile FX and pays the seller in naira.",
    image: `${config.publicUrl}/icon.svg`,
    services: [
      { name: "web", endpoint: config.publicUrl },
      { name: "MCP", endpoint: `${config.publicUrl}/mcp`, version: "2025-06-18" },
    ],
    x402Support: true,
    active: true,
    supportedTrust: ["reputation"],
  };
  const uri = `data:application/json;base64,${Buffer.from(JSON.stringify(registration)).toString("base64")}`;

  console.log(`Registering agent ${me} on ERC-8004 (${ERC8004_IDENTITY_REGISTRY})…`);
  const hash = await writeTagged({
    address: ERC8004_IDENTITY_REGISTRY,
    abi,
    functionName: "register",
    args: [uri],
  });
  const receipt = await publicClient.getTransactionReceipt({ hash });
  let agentId: bigint | undefined;
  for (const log of receipt.logs) {
    try {
      const ev = decodeEventLog({ abi, data: log.data, topics: log.topics });
      if (ev.eventName === "Registered") agentId = ev.args.agentId;
    } catch {
      /* other events */
    }
  }
  console.log(`Done: https://celoscan.io/tx/${hash}`);
  console.log(`Agent id: ${agentId ?? "(see the tx logs)"} → set ERC8004_AGENT_ID=${agentId ?? ""}`);
  console.log(`Check it on https://8004scan.io`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
