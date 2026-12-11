import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  deserializeAddress,
  deserializeDatum,
  guard,
  MeshWallet,
  mConStr1,
  mConStr2,
  output,
  spend,
  TxBuilder,
  validity,
  YaciProvider,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  DepositEscrowContract,
  getBundledDepositEscrowScript,
} from "./escrow.js";
import { hasBundledBlueprint, LANGUAGE_VERSION } from "./contract.js";
import { resolveNetwork } from "./node.js";

// End-to-end integration tests for the escrow's off-chain lifecycle:
//
// - C1.1 (create-deposit tx): builds the create-deposit transaction with
//   MeshJS, submits it to a real local devnet (Yaci DevKit), and confirms the
//   escrow UTxO lands at the `deposit_escrow` script address with the datum
//   fields `is_valid_initial_deposit` requires.
// - C1.2 (release/refund tx): exercises both success paths
//   (`ReleaseToLandlord` with mutual consent, `RefundToTenant` either after
//   the deadline or early with both signatures) and at least one on-chain
//   rejection per redeemer, so a validator regression is caught here too, not
//   just in B1.3's on-chain tests.
//
// Gated the same way as contract.integration.test.ts: runs only when a
// devnet is available (INDEXER_URL) and the on-chain blueprint has been
// bundled, so `just test` stays green with no devnet.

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

// --- Devnet funding -------------------------------------------------------
//
// The documented, project-standard way to fund a throwaway test wallet is
// Yaci DevKit's admin faucet (`provider.addressTopup` — see
// `../devnet/README.md`, "Funding test wallets"). Some local Yaci DevKit
// installs hit a known devkit bug where the admin faucet's own internal
// transaction builder fails to parse the node's current protocol parameters
// (unrelated to this project's on-/off-chain code — see the devkit's
// `FirstRunPlutusV3CostModelUpdate`/`LocalProtocolParamSupplier`) and every
// `addressTopup` call fails outright. `fundAddress` tries the documented
// faucet path first and only falls back — to a direct transfer from Yaci
// DevKit's own fixed devnet genesis account #0 — if the faucet doesn't
// actually deliver funds within a few seconds. Account #0 is the same
// test-only account every `yaci-devkit up` seeds with 10,000 ADA and prints
// to its own startup log (see "Address #0" in that output); it carries no
// real funds and is not a secret.

const GENESIS_ACCOUNT_0_EXTENDED_SKEY_BECH32 =
  "ed25519e_sk1sqr5ymxr5377q2tww7qzj8wdf9uwsx530p6txpfktvdsjvh2t3dk3q27c7gkel6anmfy4a2g6txy0f4mquwmj3pppvy3046006ulussa20jpu";
const GENESIS_ACCOUNT_0_ADDRESS =
  "addr_test1qryvgass5dsrf2kxl3vgfz76uhp83kv5lagzcp29tcana68ca5aqa6swlq6llfamln09tal7n5kvt4275ckwedpt4v7q48uhex";

/** Send `lovelace` to `toAddress` straight from the devnet's genesis account #0. */
async function fundFromGenesisAccount(
  provider: YaciProvider,
  toAddress: string,
  lovelace: bigint,
): Promise<void> {
  const { MeshTxBuilder } = await import("@meshsdk/core");
  const { addVKeyWitnessSetToTransaction, vkeyWitnessSetFor, VkeyWitness, Transaction, Crypto } =
    await import("@meshsdk/core-cst");
  const { Ed25519PrivateKey } = await import("@cardano-sdk/crypto");
  const { bech32 } = await import("bech32");

  await Crypto.ready();
  const decoded = bech32.decode(GENESIS_ACCOUNT_0_EXTENDED_SKEY_BECH32, 1000);
  const signer = Ed25519PrivateKey.fromExtendedBytes(Buffer.from(bech32.fromWords(decoded.words)));
  const pubKeyHex = signer.toPublic().hex();

  const utxos = await provider.fetchAddressUTxOs(GENESIS_ACCOUNT_0_ADDRESS);
  const txBuilder = new MeshTxBuilder({ fetcher: provider, submitter: provider });
  const unsignedTx = await txBuilder
    .txOut(toAddress, [{ unit: "lovelace", quantity: lovelace.toString() }])
    .changeAddress(GENESIS_ACCOUNT_0_ADDRESS)
    .selectUtxosFrom(utxos)
    .complete();

  const txHash = Transaction.fromCbor(unsignedTx).getId();
  const witness = new VkeyWitness(pubKeyHex, signer.sign(txHash).hex());
  const signedTx = addVKeyWitnessSetToTransaction(
    unsignedTx,
    vkeyWitnessSetFor(unsignedTx, [witness]),
  );
  await provider.submitTx(signedTx);
}

/**
 * Fund a throwaway test wallet with `ada` ADA (Yaci's topup unit). Tries the
 * admin faucet first; falls back to a direct genesis-account transfer only if
 * the faucet doesn't actually deliver a new UTxO within a few seconds.
 */
async function fundAddress(provider: YaciProvider, address: string, ada: string): Promise<void> {
  const before = (await provider.fetchAddressUTxOs(address)).length;
  await provider.addressTopup(address, ada).catch(() => undefined);
  try {
    await poll(() => provider.fetchAddressUTxOs(address), (utxos) => utxos.length > before, 5, 1000);
    return;
  } catch {
    // Faucet didn't deliver — fall back to the genesis account.
  }
  await fundFromGenesisAccount(provider, address, BigInt(Math.round(Number(ada) * 1_000_000)));
  await poll(() => provider.fetchAddressUTxOs(address), (utxos) => utxos.length > before);
}

// --- Cost-model workaround -------------------------------------------------
//
// This Yaci DevKit install's indexer never returns a `PlutusV2` entry in
// `cost_models_raw` from `/epochs/latest/parameters` (confirmed directly
// against the REST API — `PlutusV1` and `PlutusV3` are present and
// well-formed, `PlutusV2` is simply absent, consistently). Mesh's
// `YaciProvider.fetchCostModels` requires all three languages to be present
// and non-empty before building *any* Plutus transaction, even one that only
// touches `PlutusV3` scripts (as every script in this project does — see
// `LANGUAGE_VERSION` in `contract.ts`). That blanket check turns this
// devkit/indexer gap into a hard failure for every tx here, regardless of
// which language version it actually uses.
//
// `newProvider()` wraps a real `YaciProvider` so cost-model lookups fall
// back to a placeholder `PlutusV2` entry only when the indexer's own is
// missing — the real `PlutusV1`/`PlutusV3` models (the only ones any script
// here runs under) are passed through untouched. The placeholder's values
// are never used for execution-unit accounting since nothing spends a
// PlutusV2 script; it exists purely to satisfy the provider's presence
// check.
function newProvider(): YaciProvider {
  const provider = new YaciProvider(indexerUrl, adminUrl);
  return new Proxy(provider, {
    get(target, prop, receiver) {
      if (prop === "fetchCostModels") {
        return async (epoch?: number) => {
          try {
            return await target.fetchCostModels(epoch);
          } catch (error) {
            if (!(error instanceof Error) || !error.message.includes("PlutusV2")) throw error;
            const [plutusV1, , plutusV3] = await Promise.allSettled([
              Promise.resolve().then(() => fetchRawCostModel(target, "PlutusV1")),
              Promise.resolve(),
              Promise.resolve().then(() => fetchRawCostModel(target, "PlutusV3")),
            ]);
            if (plutusV1.status !== "fulfilled" || plutusV3.status !== "fulfilled") throw error;
            return [plutusV1.value, new Array(plutusV1.value.length).fill(0), plutusV3.value];
          }
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

async function fetchRawCostModel(provider: YaciProvider, language: string): Promise<number[]> {
  const res = await fetch(`${indexerUrl.replace(/\/+$/, "")}/epochs/latest/parameters`);
  const parameters = await res.json();
  const model = parameters?.cost_models_raw?.[language];
  if (!Array.isArray(model) || model.length === 0) {
    throw new Error(`devnet indexer returned no cost model for ${language}`);
  }
  return model;
}

(canRun ? describe : describe.skip)("Deposit-escrow create-deposit tx on a Yaci devnet", () => {
  it("locks the deposit at the deposit_escrow script address with a valid EscrowDatum", async () => {
    const provider = newProvider();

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

    await fundAddress(provider, tenantAddress, "5"); // collateral
    await fundAddress(provider, tenantAddress, "100"); // deposit amount + fees/change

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

// --- C1.2: release / refund -------------------------------------------------

/** A fresh throwaway wallet, funded for collateral + fees/change. */
async function fundedWallet(
  provider: YaciProvider,
): Promise<{ wallet: TxWallet; address: string; words: string[] }> {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  await fundAddress(provider, address, "5"); // collateral
  await fundAddress(provider, address, "100"); // deposit amount + fees/change
  return { wallet, address, words };
}

/** Lock a fresh deposit (tenant-funded, tenant-signed) and return its escrow UTxO. */
async function createFundedDeposit(
  provider: YaciProvider,
  network: Awaited<ReturnType<typeof resolveNetwork>>,
  tenantWallet: TxWallet,
  landlordAddress: string,
  deadline: bigint,
  amountLovelace = 50_000_000n,
): Promise<{ contract: DepositEscrowContract; escrowUtxo: UTxO }> {
  const contract = new DepositEscrowContract({
    provider,
    network,
    wallet: tenantWallet,
    arbiterKeyHash: ARBITER_KEY_HASH,
  });
  const created = await contract.createDeposit({ amountLovelace, landlordAddress, deadline });
  await created.sign();
  await created.submit();
  await confirmed(provider, created.txHash);
  const escrowUtxo = await contract.getEscrowUtxo(created.txHash);
  if (!escrowUtxo) throw new Error("create-deposit tx did not produce an escrow UTxO");
  return { contract, escrowUtxo };
}

(canRun ? describe : describe.skip)("Deposit-escrow release/refund tx on a Yaci devnet", () => {
  const FAR_FUTURE_DEADLINE = 32_503_680_000_000n; // year 3000, POSIX ms
  const PAST_DEADLINE = BigInt(Date.now() - 60_000); // already elapsed

  it("releases the deposit to the landlord with mutual consent", async () => {
    const provider = newProvider();
    const tenant = await fundedWallet(provider);
    const landlord = await fundedWallet(provider);
    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: tenant.words,
      },
      provider,
    );

    const { escrowUtxo } = await createFundedDeposit(
      provider,
      network,
      tenant.wallet,
      landlord.address,
      FAR_FUTURE_DEADLINE,
    );

    // The landlord initiates and pays for the release; the tenant co-signs.
    const landlordContract = new DepositEscrowContract({
      provider,
      network,
      wallet: landlord.wallet,
      arbiterKeyHash: ARBITER_KEY_HASH,
    });
    const built = await landlordContract.release(escrowUtxo);
    await built.sign();
    await built.sign({ signers: tenant.wallet, partial: true });
    await built.submit();
    await confirmed(provider, built.txHash);

    // The landlord is both the payout recipient and the fee-paying wallet
    // here, so this tx can produce a second UTxO at their address (their own
    // change) alongside the escrow payout — match on the payout amount, not
    // just the txHash, so the assertion isn't sensitive to output ordering.
    const landlordUtxos = await provider.fetchAddressUTxOs(landlord.address);
    const payout = landlordUtxos.find(
      (u) =>
        u.input.txHash === built.txHash &&
        u.output.amount.find((a) => a.unit === "lovelace")?.quantity === "50000000",
    );
    expect(payout, "the release tx should pay the landlord exactly the deposit amount").toBeDefined();
  }, 180_000);

  it("refunds the tenant after the lease deadline, with the tenant alone", async () => {
    const provider = newProvider();
    const tenant = await fundedWallet(provider);
    const landlord = await fundedWallet(provider);
    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: tenant.words,
      },
      provider,
    );

    const { contract, escrowUtxo } = await createFundedDeposit(
      provider,
      network,
      tenant.wallet,
      landlord.address,
      PAST_DEADLINE,
    );

    const built = await contract.refund(escrowUtxo, { at: Date.now() });
    await built.sign();
    await built.submit();
    await confirmed(provider, built.txHash);

    // The tenant is both the payout recipient and the fee-paying wallet
    // here, so this tx can produce a second UTxO at their address (their own
    // change) alongside the escrow payout — match on the payout amount, not
    // just the txHash, so the assertion isn't sensitive to output ordering.
    const tenantUtxos = await provider.fetchAddressUTxOs(tenant.address);
    const payout = tenantUtxos.find(
      (u) =>
        u.input.txHash === built.txHash &&
        u.output.amount.find((a) => a.unit === "lovelace")?.quantity === "50000000",
    );
    expect(payout, "the refund tx should pay the tenant exactly the deposit amount").toBeDefined();
  }, 180_000);

  it("refunds the tenant early with both parties' consent", async () => {
    const provider = newProvider();
    const tenant = await fundedWallet(provider);
    const landlord = await fundedWallet(provider);
    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: tenant.words,
      },
      provider,
    );

    const { contract, escrowUtxo } = await createFundedDeposit(
      provider,
      network,
      tenant.wallet,
      landlord.address,
      FAR_FUTURE_DEADLINE,
    );

    const built = await contract.refund(escrowUtxo, { at: Date.now() });
    await built.sign();
    await built.sign({ signers: landlord.wallet, partial: true });
    await built.submit();
    await confirmed(provider, built.txHash);

    // The tenant is both the payout recipient and the fee-paying wallet
    // here, so this tx can produce a second UTxO at their address (their own
    // change) alongside the escrow payout — match on the payout amount, not
    // just the txHash, so the assertion isn't sensitive to output ordering.
    const tenantUtxos = await provider.fetchAddressUTxOs(tenant.address);
    const payout = tenantUtxos.find(
      (u) =>
        u.input.txHash === built.txHash &&
        u.output.amount.find((a) => a.unit === "lovelace")?.quantity === "50000000",
    );
    expect(payout, "the early-refund tx should pay the tenant exactly the deposit amount").toBeDefined();
  }, 180_000);

  it("rejects a release missing the tenant's signature", async () => {
    const provider = newProvider();
    const tenant = await fundedWallet(provider);
    const landlord = await fundedWallet(provider);
    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: tenant.words,
      },
      provider,
    );

    const { escrowUtxo } = await createFundedDeposit(
      provider,
      network,
      tenant.wallet,
      landlord.address,
      FAR_FUTURE_DEADLINE,
    );

    // Build the release transaction by hand (bypassing the safe `release()`
    // helper) so only the landlord — not the tenant — is a required signer.
    // `deposit_escrow`'s ReleaseToLandlord requires both (spec/escrow.md), so
    // Mesh's local script evaluation inside `build()` should reject this.
    const rawBuilder = new TxBuilder({ network, provider });
    // The escrow's script is parameterised with the arbiter, and this raw
    // build has to use the same one the escrow was locked under.
    const validatorCode = getBundledDepositEscrowScript(ARBITER_KEY_HASH);

    await expect(
      rawBuilder.build(
        [
          spend.plutus({
            utxo: escrowUtxo,
            script: { code: validatorCode, version: LANGUAGE_VERSION },
            redeemer: { data: mConStr1([]) }, // EscrowRedeemer::ReleaseToLandlord
            label: "escrowRelease",
          }),
          output({
            address: landlord.address,
            value: { lovelace: 50_000_000n },
            label: "landlordPayout",
          }),
          guard.pubKey({ address: landlord.address }), // tenant guard omitted on purpose
        ],
        { payer: landlord.wallet },
      ),
    ).rejects.toThrow();
  }, 180_000);

  it("rejects an early refund with the tenant alone (no consent, deadline not passed)", async () => {
    const provider = newProvider();
    const tenant = await fundedWallet(provider);
    const landlord = await fundedWallet(provider);
    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: tenant.words,
      },
      provider,
    );

    const { escrowUtxo } = await createFundedDeposit(
      provider,
      network,
      tenant.wallet,
      landlord.address,
      FAR_FUTURE_DEADLINE,
    );

    // Tenant alone, no validity bound, deadline far in the future: neither
    // `lease_ended` nor `both_signed` holds, so `validate_refund` must reject.
    const rawBuilder = new TxBuilder({ network, provider });
    // The escrow's script is parameterised with the arbiter, and this raw
    // build has to use the same one the escrow was locked under.
    const validatorCode = getBundledDepositEscrowScript(ARBITER_KEY_HASH);

    await expect(
      rawBuilder.build(
        [
          spend.plutus({
            utxo: escrowUtxo,
            script: { code: validatorCode, version: LANGUAGE_VERSION },
            redeemer: { data: mConStr2([]) }, // EscrowRedeemer::RefundToTenant
            label: "escrowRefund",
          }),
          output({
            address: tenant.address,
            value: { lovelace: 50_000_000n },
            label: "tenantPayout",
          }),
          guard.pubKey({ address: tenant.address }), // landlord consent omitted on purpose
        ],
        { payer: tenant.wallet },
      ),
    ).rejects.toThrow();
  }, 180_000);
});
