import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname) } },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // No network: in-memory KV, a throwaway mnemonic and agent key (Hardhat's public test values).
    env: {
      KV_MEMORY: "1",
      DEPOSIT_MNEMONIC: "test test test test test test test test test test test junk",
      AGENT_PRIVATE_KEY: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
      ATTRIBUTION_CODE: "celo_c5d76f6c4363",
      DEPOSIT_TOLERANCE_BPS: "300",
    },
  },
});
