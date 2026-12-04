/**
 * Textile FX RFQ v2 client (taker side) for the USD₮ ⇄ cNGN corridor on Celo.
 * Docs: https://docs.textilecredit.com/api/v2/rfq.html
 *
 * Flow: preview (indicative) → request (firm quote bound to our wallet)
 *       → approve sell token to the reactor if needed → broadcast transactions.swap
 *       → report the hash with /submit.
 */
import { erc20Abi, getAddress, toHex, type Address, type Hex } from "viem";
import { randomBytes } from "node:crypto";
import { CHAIN_ID, TEXTILE_API, config } from "./config";
import { agentAccount, erc20Allowance, publicClient, sendTagged, writeTagged } from "./chain";

export interface TextileQuote {
  sellAmount: string;
  buyAmount: string;
  feeAmount: string;
  takerPays: string;
  expiresAt: string;
  orderDeadline: string;
  reactor: Address;
  taker: Address;
}

export interface TextileFirmQuote {
  rfqId: string;
  claimToken: string;
  status: "quoted";
  quote: TextileQuote;
  transactions: {
    approval?: { to: Address; data: Hex; value: string; chainId: number };
    swap: { to: Address; data: Hex; value: string; chainId: number };
  };
  attributionSuffix?: Hex | null;
}

export interface NoQuote {
  status: "no_quote";
  reason?: string;
  retryAfterMs?: number;
  availableSellAmount?: string;
  availableBuyAmount?: string;
}

type Side = { sellAmount: string } | { buyAmount: string };

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json", ...extra };
  if (config.textileApiKey) h.authorization = `Bearer ${config.textileApiKey}`;
  return h;
}

async function post<T>(path: string, body: unknown, extraHeaders?: Record<string, string>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${TEXTILE_API}${path}`, {
      method: "POST",
      headers: headers(extraHeaders),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(75_000), // firm requests can block while makers respond
    });
  } catch (e) {
    throw new Error(`Could not reach Textile FX (${(e as Error).message}). Retry shortly.`);
  }
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Textile ${path} ${res.status}: ${text.slice(0, 300)}`);
  }
  if (!res.ok) {
    const err = new Error(`Textile ${path} ${res.status}: ${JSON.stringify(json).slice(0, 400)}`) as Error & {
      code?: string;
      status?: number;
    };
    err.code = json?.error?.code ?? json?.code ?? json?.error;
    err.status = res.status;
    throw err;
  }
  return (json?.data ?? json) as T;
}

/** Indicative price. No wallet, nothing reserved. */
export async function previewQuote(sellToken: Address, buyToken: Address, side: Side) {
  const data = await post<any>("/rfq/preview", { chainId: CHAIN_ID, sellToken, buyToken, ...side });
  if (data?.status === "no_quote") return data as NoQuote;
  const q = data?.quote ?? data;
  return {
    status: "preview" as const,
    sellAmount: String(q.takerPays ?? q.sellAmount),
    buyAmount: String(q.buyAmount),
    raw: data,
  };
}

/** EIP-712 TakerControl proof: shows Textile we hold the taker wallet (keyless mode). */
async function takerProof() {
  const account = agentAccount();
  const nonce = toHex(randomBytes(32));
  const issuedAt = Date.now();
  const signature = await account.signTypedData({
    domain: { name: "Textile Taker Control", version: "1", chainId: CHAIN_ID },
    types: {
      TakerControl: [
        { name: "taker", type: "address" },
        { name: "chainId", type: "uint256" },
        { name: "nonce", type: "bytes32" },
        { name: "issuedAt", type: "uint256" },
      ],
    },
    primaryType: "TakerControl",
    message: { taker: account.address, chainId: BigInt(CHAIN_ID), nonce, issuedAt: BigInt(issuedAt) },
  });
  return { nonce, issuedAt, signature };
}

/** Firm quote bound to the agent wallet. Retries once on a transient no_quote. */
export async function requestFirmQuote(
  sellToken: Address,
  buyToken: Address,
  side: Side,
): Promise<TextileFirmQuote | NoQuote> {
  const taker = agentAccount().address;
  const body: Record<string, unknown> = { chainId: CHAIN_ID, sellToken, buyToken, ...side, taker };
  if (config.textileApiKey) {
    body.includeAttribution = true;
    body.builderCodes = [config.attributionCode];
  } else {
    body.takerProof = await takerProof();
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    let data: any;
    try {
      data = await post<any>("/rfq/request", body);
    } catch (e: any) {
      // Proof expired or rejected: sign a fresh one and retry.
      if (!config.textileApiKey && (e.code === "proof_of_control_required" || e.status === 401) && attempt < 2) {
        body.takerProof = await takerProof();
        continue;
      }
      throw e;
    }
    if (data?.status === "quoted") return data as TextileFirmQuote;
    const nq = data as NoQuote;
    if (nq.reason === "no_valid_quote" || nq.retryAfterMs) {
      await new Promise((r) => setTimeout(r, Math.min(nq.retryAfterMs ?? 1500, 5000)));
      if (!config.textileApiKey) body.takerProof = await takerProof();
      continue;
    }
    return nq;
  }
  return { status: "no_quote", reason: "no_valid_quote_after_retries" };
}

export async function submitHash(rfqId: string, claimToken: string, txHash: Hex) {
  try {
    await post(`/rfq/${rfqId}/submit`, { txHash }, { "X-Rfq-Claim": claimToken });
  } catch (e) {
    // Settlement is reconciled onchain; a failed submit is not a failed swap.
    console.warn("[textile] submit failed (non-fatal):", (e as Error).message);
  }
}

export async function getRfq(rfqId: string, claimToken: string) {
  const res = await fetch(`${TEXTILE_API}/rfq/${rfqId}`, { headers: headers({ "X-Rfq-Claim": claimToken }) });
  return (await res.json())?.data;
}

/**
 * Execute a firm quote from the agent wallet. Both the approval and the swap
 * carry our attribution tag (Textile's own tag is kept if it added one).
 */
export async function executeQuote(firm: TextileFirmQuote): Promise<{ approvalTx?: Hex; swapTx: Hex }> {
  const owner = agentAccount().address;
  const sellToken = getAddress(firm.transactions.approval?.to ?? "0x0000000000000000000000000000000000000000");
  const reactor = getAddress(firm.quote.reactor);
  const need = BigInt(firm.quote.takerPays);

  let approvalTx: Hex | undefined;
  if (firm.transactions.approval) {
    const current = await erc20Allowance(sellToken, owner, reactor);
    if (current < need) {
      // USDT-style tokens can refuse changing a non-zero allowance; reset to 0 first.
      if (current > 0n) {
        await writeTagged({ address: sellToken, abi: erc20Abi, functionName: "approve", args: [reactor, 0n] });
      }
      approvalTx = await sendTagged({ to: firm.transactions.approval.to, data: firm.transactions.approval.data });
    }
  }

  if (Date.now() >= Date.parse(firm.quote.expiresAt)) {
    throw new Error("Textile quote expired before the swap could be sent; request a new one.");
  }

  const swapTx = await sendTagged({ to: firm.transactions.swap.to, data: firm.transactions.swap.data });
  await submitHash(firm.rfqId, firm.claimToken, swapTx);
  return { approvalTx, swapTx };
}

/** Amount of `token` that actually reached `to` in a mined tx (sum of ERC-20 Transfer logs). */
export async function receivedInTx(txHash: Hex, token: Address, to: Address): Promise<bigint> {
  const receipt = await publicClient.getTransactionReceipt({ hash: txHash });
  const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  let total = 0n;
  for (const log of receipt.logs) {
    if (getAddress(log.address) !== getAddress(token) || log.topics[0] !== TRANSFER) continue;
    const dest = getAddress(`0x${log.topics[2]!.slice(26)}`);
    if (dest === getAddress(to)) total += BigInt(log.data);
  }
  return total;
}
