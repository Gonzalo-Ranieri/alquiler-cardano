import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { deserializeAddress, MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { DepositEscrowContract } from "./escrow.js";
import { hasBundledBlueprint } from "./contract.js";
import { resolveNetwork } from "./node.js";

// End-to-end integration test for ticket C1.1 (off-chain: create-deposit tx):
// builds the create-deposit transaction with MeshJS, submits it to a real
// local devnet (Yaci DevKit), and confirms the escrow UTxO lands at the
// `deposit_escrow` script address with the datum fields `is_valid_initial_deposit`
// requires. Gated the same way as contract.integration.test.ts: runs only
// when a devnet is available (INDEXER_URL) and the on-chain blueprint has
// been bundled, so `just test` stays green with no devnet.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

/**
 * The arbiter's key hash — a deployment constant of the `deposit_escrow`
 * validator. Any 28 bytes of hex will do for a test that never opens a
 * dispute; the real one has to belong to the wallet that will arbitrate.
 */
const ARBITER_KEY_HASH =
  "9c3f1a7e5b2d8064f1e3a9c7b5d2e8f4a6c1b3d5e7f9a2c4b6d8e0f2";

const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (requireDevnet && indexerUrl !== "" && !hasBundledBlueprint()) {
  describe("Deposit-escrow create-deposit tx on a Yaci devnet", () => {
    it("must run under CARDANO_INIT_REQUIRE_DEVNET (devnet is live)", () => {
      throw new Error(
        "Devnet is live but no bundled blueprint — build the on-chain component first.",
      );
    });
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Poll `fn` until `ok(result)` or we run out of tries. */
async function poll<T>(
  fn: () => Promise<T>,
  ok: (v: T) => boolean,
  tries = 60,
  ms = 1000,
): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for the devnet to reach the expected state");
}

/** Wait until a submitted tx is on-chain (its outputs are queryable). */
async function confirmed(
  provider: YaciProvider,
  txHash: string,
  tries = 60,
  ms = 1000,
): Promise<void> {
  for (let i = 0; i < tries; i++) {
    try {
      const utxos = await provider.fetchUTxOs(txHash);
      if (utxos.length > 0) return;
    } catch {
      // not indexed yet — keep waiting
    }
    await wait(ms);
  }
  throw new Error(`tx ${txHash} was not confirmed on the devnet in time`);
}

(canRun ? describe : describe.skip)("Deposit-escrow create-deposit tx on a Yaci devnet", () => {
  it("locks the deposit at the deposit_escrow script address with a valid EscrowDatum", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);

    // Tenant: a fresh throwaway wallet, funded from the devnet faucet.
    const tenantBrewed = MeshWallet.brew();
    const tenantWords = Array.isArray(tenantBrewed)
      ? tenantBrewed
      : String(tenantBrewed).split(" ");
    const tenantWallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words: tenantWords },
    });
    await tenantWallet.init();
    const tenantAddress = await tenantWallet.getChangeAddress();

    // Landlord: a second throwaway wallet — only its address is needed here.
    const landlordBrewed = MeshWallet.brew();
    const landlordWords = Array.isArray(landlordBrewed)
      ? landlordBrewed
      : String(landlordBrewed).split(" ");
    const landlordWallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words: landlordWords },
    });
    await landlordWallet.init();
    const landlordAddress = await landlordWallet.getChangeAddress();

    await provider.addressTopup(tenantAddress, "10"); // 10 ADA (collateral)
    await provider.addressTopup(tenantAddress, "10000"); // 10,000 ADA (funds)
    await poll(
      () => provider.fetchAddressUTxOs(tenantAddress),
      (utxos) => utxos.length >= 2,
    );

    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: tenantWords,
      },
      provider,
    );
    const contract = new DepositEscrowContract({
      provider,
      network,
      wallet: tenantWallet,
      arbiterKeyHash: ARBITER_KEY_HASH,
    });

    const amountLovelace = 50_000_000n;
    const deadline = 1_893_456_000_000n; // far-future POSIX ms

    const created = await contract.createDeposit({
      amountLovelace,
      landlordAddress,
      deadline,
    });
    await created.sign();
    await created.submit();
    await confirmed(provider, created.txHash);

    const escrowUtxo = await contract.getEscrowUtxo(created.txHash);
    expect(escrowUtxo, "the create-deposit tx should produce an escrow UTxO").toBeDefined();
    expect(escrowUtxo!.output.address).toBe(contract.scriptAddress);
    expect(escrowUtxo!.output.amount.find((a) => a.unit === "lovelace")?.quantity).toBe(
      amountLovelace.toString(),
    );
    expect(escrowUtxo!.output.plutusData).toBeDefined();

    // Decode the inline datum back and check it against is_valid_initial_deposit's
    // structural requirements (state Active, deposit_amount > 0 and == locked
    // lovelace, deadline > 0, landlord != tenant) plus the exact addresses.
    const { deserializeDatum } = await import("@meshsdk/core");
    const datum = deserializeDatum<any>(escrowUtxo!.output.plutusData!);
    expect(datum.fields[0].int).toBe(amountLovelace);
    expect(datum.fields[3].int).toBe(deadline);
    // Mesh's deserializeDatum names a Constr's tag "constructor", not "alternative".
    expect(Number(datum.fields[4].constructor)).toBe(0); // EscrowState::Active
    expect(datum.fields[4].fields).toEqual([]);

    const tenantKeyHash = deserializeAddress(tenantAddress).pubKeyHash;
    const landlordKeyHash = deserializeAddress(landlordAddress).pubKeyHash;
    expect(datum.fields[1].fields[0].fields[0].bytes).toBe(landlordKeyHash);
    expect(datum.fields[2].fields[0].fields[0].bytes).toBe(tenantKeyHash);
    expect(landlordKeyHash).not.toBe(tenantKeyHash);
  }, 180_000);
});
