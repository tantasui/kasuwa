/**
 * Register the MyShop AI store agent on ERC-8004 (Celo mainnet) from the agent wallet.
 * The registration file (scripts/agent-registration.ts) is embedded as a data: URI.
 * The transaction carries the attribution tag.
 *
 *   npm run register-agent
 * Then put the printed agent id in your env as ERC8004_AGENT_ID.
 */
import "./env";
import { decodeEventLog, parseAbi } from "viem";
import { ERC8004_IDENTITY_REGISTRY } from "../lib/config";
import { agentRegistrationUri } from "./agent-registration";
import { agentAccount, publicClient, writeTagged } from "../lib/chain";

const abi = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

async function main() {
  const me = agentAccount().address;
  const uri = agentRegistrationUri();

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
