/** The ERC-8004 registration file for the store agent, embedded as a data: URI (no IPFS needed). */
import { config } from "../lib/config";

export function agentRegistrationUri(): string {
  if (config.publicUrl.includes("localhost")) {
    throw new Error("Set PUBLIC_URL to your deployed URL first (https://myshopai.store): it goes into the agent's public registration.");
  }
  const registration = {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: "MyShop AI",
    description:
      "MyShop AI opens online stores for small sellers from a chat and sells to people and AI agents. Buyers pay USD₮ on " +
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
  return `data:application/json;base64,${Buffer.from(JSON.stringify(registration)).toString("base64")}`;
}
