/**
 * Day-one sanity check for the corridor. Read-only unless you pass --firm.
 *   npm run textile-check            → indicative USD₮ price for ₦5,000 of cNGN
 *   npm run textile-check -- --firm  → also requests a FIRM quote bound to the agent wallet
 *                                      (signs a free proof; sends nothing; cancel is automatic on expiry)
 *   npm run textile-check -- --swap  → firm quote AND executes it: a real, tagged ~$3 USD₮→cNGN swap
 */
import "./env";
import { formatUnits, parseUnits } from "viem";
import { TOKENS, config } from "../lib/config";
import { agentAccount, erc20Balance, publicClient } from "../lib/chain";
import { executeQuote, previewQuote, requestFirmQuote } from "../lib/textile";

const NGN = Number(process.env.CHECK_NGN ?? 5000);
const firm = process.argv.includes("--firm") || process.argv.includes("--swap");
const swap = process.argv.includes("--swap");

async function main() {
  console.log(`Corridor USD₮ → cNGN on Celo, target ₦${NGN.toLocaleString()}`);
  const buyAmount = parseUnits(String(NGN), 6).toString();
  const p = await previewQuote(TOKENS.USDT.address, TOKENS.CNGN.address, { buyAmount });
  if (p.status !== "preview") {
    console.log("Preview: NO QUOTE", p);
  } else {
    const usdt = Number(formatUnits(BigInt(p.sellAmount), 6));
    console.log(`Preview: ${usdt} USD₮ → ₦${NGN} (≈ ₦${(NGN / usdt).toFixed(2)} per USD₮)`);
  }
  if (!firm) return;

  const me = agentAccount().address;
  const [celo, usdt, cngn] = await Promise.all([
    publicClient.getBalance({ address: me }),
    erc20Balance(TOKENS.USDT.address, me),
    erc20Balance(TOKENS.CNGN.address, me),
  ]);
  console.log(`Agent ${me}: ${formatUnits(celo, 18)} CELO, ${formatUnits(usdt, 6)} USD₮, ${formatUnits(cngn, 6)} cNGN`);
  console.log(`Attribution code: ${config.attributionCode}`);

  const q = await requestFirmQuote(TOKENS.USDT.address, TOKENS.CNGN.address, { buyAmount });
  if (q.status !== "quoted") {
    console.log("Firm: NO QUOTE", q);
    return;
  }
  console.log(
    `Firm quote ${q.rfqId}: pay ${formatUnits(BigInt(q.quote.takerPays), 6)} USD₮ → get ${formatUnits(BigInt(q.quote.buyAmount), 6)} cNGN, expires ${q.quote.expiresAt}`,
  );
  if (!swap) return;
  const res = await executeQuote(q);
  console.log("Swapped:", res, `\nhttps://celoscan.io/tx/${res.swapTx}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
