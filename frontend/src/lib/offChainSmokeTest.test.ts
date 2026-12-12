import { describe, expect, it } from "vitest";
import { offChainSmokeTest } from "./offChainSmokeTest.ts";

// Scaffold-level smoke test: proves the "alquiler-cardano-off-chain" local
// dependency resolves and its types/exports are usable from this package —
// not a test of any real screen (there are none yet, see AGENTS.md).
describe("off-chain package wiring", () => {
  it("resolves the DepositEscrowContract and PaymentContract exports", () => {
    const result = offChainSmokeTest();
    expect(result.depositEscrowContractName).toBe("DepositEscrowContract");
    expect(result.paymentContractName).toBe("PaymentContract");
    expect(result.languageVersion).toBe("V3");
  });
});
