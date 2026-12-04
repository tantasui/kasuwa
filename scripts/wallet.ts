/** Make a fresh wallet for the store agent (or a demo buyer). Prints the key ONCE — save it. */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const key = generatePrivateKey();
const account = privateKeyToAccount(key);
console.log("Address:     ", account.address);
console.log("Private key: ", key);
console.log("\nPut the private key in .env as AGENT_PRIVATE_KEY (store agent) or BUYER_PRIVATE_KEY (demo buyer).");
console.log("Never commit it. Fund the address with a little CELO for gas.");
