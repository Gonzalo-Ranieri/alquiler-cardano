import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The two devnet integration tests share one Yaci faucet; running files in
    // parallel makes their top-ups race (HTTP 500 "Topup failed"). Sequential
    // files keep `just test` deterministic against a local devnet.
    fileParallelism: false,
  },
});
