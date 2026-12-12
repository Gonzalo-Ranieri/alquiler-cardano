// Smoke test for the off-chain package wiring (see AGENTS.md scaffold task,
// item 5): import real symbols from `alquiler-cardano-off-chain` (the
// package's default/browser-safe entry point — never the "./node" subpath,
// which is Node-only and must not reach a browser bundle) and prove the
// import path, types and build actually resolve.
//
// This does NOT call these builders — that's D1.1/D1.2 (landlord) and
// D2.1/D2.2 (tenant)'s job, once they have a provider/wallet to build
// transactions against. This only proves the wiring works.
import {
  DepositEscrowContract,
  LANGUAGE_VERSION,
  PaymentContract,
} from "alquiler-cardano-off-chain";

export type OffChainSmokeTestResult = {
  languageVersion: string;
  depositEscrowContractName: string;
  paymentContractName: string;
};

export function offChainSmokeTest(): OffChainSmokeTestResult {
  return {
    languageVersion: LANGUAGE_VERSION,
    depositEscrowContractName: DepositEscrowContract.name,
    paymentContractName: PaymentContract.name,
  };
}
