/**
 * x402 seller side, done by hand inside Next.js route handlers (no Hono/Express).
 * Payments settle through Celo's hosted facilitator (api.x402.celo.org): the buyer
 * signs an EIP-3009 authorization, the facilitator moves USD₮ buyer → store agent
 * wallet and pays the gas. The buyer needs no CELO.
 *
 * Note: Celo's facilitator does not write ERC-8021 tags on settlements yet, so we
 * declare our code with the builder-code extension (applied once the facilitator
 * ships it) and every transaction the agent itself sends afterwards is tagged.
 */
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import {
  decodePaymentSignatureHeader,
  encodePaymentRequiredHeader,
  encodePaymentResponseHeader,
} from "@x402/core/http";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { NETWORK, TOKENS, X402_FACILITATOR_URL, config } from "./config";
import { agentAccount } from "./chain";

let serverPromise: Promise<x402ResourceServer> | null = null;

function resourceServer() {
  if (!serverPromise) {
    serverPromise = (async () => {
      const facilitator = new HTTPFacilitatorClient({
        url: X402_FACILITATOR_URL,
        createAuthHeaders: async () => {
          const h: Record<string, string> = config.x402ApiKey ? { "X-API-Key": config.x402ApiKey } : {};
          return { verify: h, settle: h, supported: h };
        },
      });
      const server = new x402ResourceServer(facilitator);
      server.register(NETWORK, new ExactEvmScheme());
      await server.initialize();
      return server;
    })().catch((e) => {
      serverPromise = null;
      throw e;
    });
  }
  return serverPromise;
}

async function requirementsFor(usdtAmount: bigint): Promise<PaymentRequirements[]> {
  const server = await resourceServer();
  return server.buildPaymentRequirements({
    scheme: "exact",
    network: NETWORK,
    payTo: agentAccount().address,
    price: {
      amount: usdtAmount.toString(),
      asset: TOKENS.USDT.address,
      extra: { ...TOKENS.USDT.eip712 },
    },
    maxTimeoutSeconds: 300,
  });
}

export type PaymentOutcome =
  | { kind: "respond"; response: Response }
  | { kind: "paid"; txHash?: string; payer?: string; paymentResponseHeader: string };

/**
 * Handle one x402-protected request for a fixed USD₮ amount.
 *  - No PAYMENT-SIGNATURE header → 402 with requirements (header + JSON body).
 *  - Header present → verify + settle via the facilitator → "paid".
 */
export async function handleX402(req: Request, usdtAmount: bigint, description: string): Promise<PaymentOutcome> {
  const server = await resourceServer();
  const requirements = await requirementsFor(usdtAmount);
  const resource = {
    url: req.url,
    description,
    mimeType: "application/json",
    serviceName: "MyShop AI",
  };

  const sig = req.headers.get("PAYMENT-SIGNATURE") ?? req.headers.get("X-PAYMENT");
  const challenge = async (error?: string) => {
    const paymentRequired = await server.createPaymentRequiredResponse(requirements, resource, error, {
      "builder-code": { info: { a: config.attributionCode } },
    });
    return new Response(JSON.stringify(paymentRequired), {
      status: 402,
      headers: {
        "content-type": "application/json",
        "PAYMENT-REQUIRED": encodePaymentRequiredHeader(paymentRequired),
        "cache-control": "no-store",
      },
    });
  };

  if (!sig) return { kind: "respond", response: await challenge() };

  let payload: PaymentPayload;
  try {
    payload = decodePaymentSignatureHeader(sig) as PaymentPayload;
  } catch {
    return { kind: "respond", response: await challenge("invalid_payment_header") };
  }

  const matched = server.findMatchingRequirements(requirements, payload);
  if (!matched) return { kind: "respond", response: await challenge("payment_does_not_match_requirements") };

  const verified = await server.verifyPayment(payload, matched).catch((e: any) => ({
    isValid: false,
    invalidReason: e?.invalidReason ?? e?.message ?? "verify_failed",
    payer: undefined,
  }));
  if (!verified.isValid) return { kind: "respond", response: await challenge(verified.invalidReason ?? "invalid_payment") };

  if (!config.x402ApiKey) {
    return {
      kind: "respond",
      response: Response.json({ error: "Server is missing X402_API_KEY, so it cannot settle payments." }, { status: 503 }),
    };
  }

  const settled = await server.settlePayment(payload, matched).catch((e: any) => ({
    success: false,
    errorReason: e?.errorReason ?? e?.message ?? "settle_failed",
    transaction: "",
    network: matched.network,
  }));
  if (!settled.success) {
    return {
      kind: "respond",
      response: Response.json({ error: "Payment settlement failed", reason: (settled as any).errorReason }, { status: 402 }),
    };
  }
  return {
    kind: "paid",
    txHash: settled.transaction,
    payer: (settled as any).payer ?? verified.payer,
    paymentResponseHeader: encodePaymentResponseHeader(settled as any),
  };
}
