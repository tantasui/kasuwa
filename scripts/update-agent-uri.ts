/**
 * Point the existing ERC-8004 agent (ERC8004_AGENT_ID, e.g. #10260) at the current
 * registration file: name "MyShop AI", web + MCP endpoints on PUBLIC_URL.
 * Calls setAgentURI from the agent wallet (the agent's owner) as a tagged tx.
 * Does not register a new agent.
 *
 *   npm run update-agent-uri            # sends the tx
 *   npm run update-agent-uri -- --dry   # shows what would change, sends nothing
 */
import "./env";
import { parseAbi } from "viem";
import { ERC8004_IDENTITY_REGISTRY, config } from "../lib/config";
import { agentAccount, publicClient, writeTagged } from "../lib/chain";
import { agentRegistrationUri } from "./agent-registration";

const abi = parseAbi([
  "function setAgentURI(uint256 agentId, string newURI)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function ownerOf(uint256 tokenId) view returns (address)",
]);

function describe(uri: string): string {
  const m = uri.match(/^data:application\/json;base64,(.+)$/);
  if (!m) return uri;
  try {
    const j = JSON.parse(Buffer.from(m[1], "base64").toString("utf8"));
    return `${j.name} · ${(j.services ?? j.endpoints ?? []).map((s: any) => s.endpoint ?? s.url).join(", ")}`;
  } catch {
    return "(unreadable data: URI)";
  }
}

async function main() {
  if (!config.erc8004AgentId) throw new Error("Set ERC8004_AGENT_ID (e.g. 10260) first.");
  const agentId = BigInt(config.erc8004AgentId);
  const me = agentAccount().address;
  const owner = await publicClient.readContract({ address: ERC8004_IDENTITY_REGISTRY, abi, functionName: "ownerOf", args: [agentId] });
  if (owner.toLowerCase() !== me.toLowerCase()) {
    throw new Error(`Agent #${agentId} is owned by ${owner}, not the agent wallet ${me}. Nothing sent.`);
  }
  const current = await publicClient.readContract({ address: ERC8004_IDENTITY_REGISTRY, abi, functionName: "tokenURI", args: [agentId] });
  const next = agentRegistrationUri();
  console.log(`Agent #${agentId}\n  now:  ${describe(current)}\n  next: ${describe(next)}`);
  if (current === next) return console.log("Already up to date. Nothing sent.");
  if (process.argv.includes("--dry")) return console.log("Dry run: nothing sent.");

  const hash = await writeTagged({ address: ERC8004_IDENTITY_REGISTRY, abi, functionName: "setAgentURI", args: [agentId, next] });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`setAgentURI reverted: https://celoscan.io/tx/${hash}`);
  console.log(`Updated (tagged): https://celoscan.io/tx/${hash}\nCheck it on https://8004scan.io`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
