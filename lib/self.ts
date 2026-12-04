/**
 * Self Agent ID gate for agent buyers.
 * Agents sign each request with their key (x-self-agent-* headers, see
 * @selfxyz/agent-sdk `SelfAgent.fetch`). We recover the signer and check the
 * Self Agent ID registry on Celo: is there a real, unique human behind this agent?
 */
import { SelfAgentVerifier } from "@selfxyz/agent-sdk";
import { config } from "./config";

let verifier: SelfAgentVerifier | null = null;
function getVerifier() {
  if (!verifier) {
    verifier = SelfAgentVerifier.create().network(config.selfNetwork).build();
  }
  return verifier;
}

export interface AgentIdentity {
  /** Signature present and valid, and the registry says a human backs this agent. */
  verified: boolean;
  address?: string;
  agentId?: string;
  reason?: string;
}

/** `rawBody` must be the exact body string the agent signed. */
export async function identifyAgent(req: Request, rawBody: string): Promise<AgentIdentity> {
  const signature = req.headers.get("x-self-agent-signature");
  const timestamp = req.headers.get("x-self-agent-timestamp");
  if (!signature || !timestamp) return { verified: false, reason: "no Self Agent ID signature headers" };
  try {
    const url = new URL(req.url);
    const result = await getVerifier().verify({
      signature,
      timestamp,
      method: req.method,
      url: url.pathname + url.search,
      body: rawBody || undefined,
      keytype: req.headers.get("x-self-agent-keytype") ?? undefined,
      agentKey: req.headers.get("x-self-agent-key") ?? undefined,
    });
    return {
      verified: result.valid,
      address: result.agentAddress || undefined,
      agentId: result.agentId ? result.agentId.toString() : undefined,
      reason: result.valid ? undefined : result.error,
    };
  } catch (e) {
    return { verified: false, reason: `Self registry check failed: ${(e as Error).message}` };
  }
}
