import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { deserializeAddress, MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import { DepositEscrowContract } from "./escrow.js";
import { resolveNetwork } from "./node.js";
import { fundAddress } from "./test-support/funding.js";

// End-to-end integration test for ticket B3 (the two-of-three dispute):
// creates a deposit, opens a dispute over it, resolves it with two of the
// three signatures, and checks where the deposit ended up. Gated the same way
// as the other integration tests: runs only when a devnet is available
// (INDEXER_URL) and the on-chain blueprint has been bundled, so `just test`
// stays green with no devnet.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (requireDevnet && indexerUrl !== "" && !hasBundledBlueprint()) {
  describe("the two-of-three dispute on a Yaci devnet", () => {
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

function freshWallet(provider: YaciProvider): MeshWallet {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  return new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
}

function lovelaceOf(
  utxos: { output: { amount: { unit: string; quantity: string }[] } }[],
): bigint {
  return utxos.reduce((sum, utxo) => {
    const lovelace = utxo.output.amount.find((asset) => asset.unit === "lovelace");
    return sum + BigInt(lovelace?.quantity ?? "0");
  }, 0n);
}

const DEPOSIT = 50_000_000n;

(canRun ? describe : describe.skip)("the two-of-three dispute on a Yaci devnet", () => {
  it("opens a dispute over the deposit and resolves it with two signatures", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);

    const tenantWallet = freshWallet(provider);
    await tenantWallet.init();
    const tenantAddress = await tenantWallet.getChangeAddress();

    const landlordWallet = freshWallet(provider);
    await landlordWallet.init();
    const landlordAddress = await landlordWallet.getChangeAddress();

    // The arbiter is a third party whose key hash is a deployment constant
    // of the validator: it must be the hash of a key somebody holds, so the
    // quorum can really be two of three.
    const arbiterWallet = freshWallet(provider);
    await arbiterWallet.init();
    const arbiterAddress = await arbiterWallet.getChangeAddress();
    const arbiterKeyHash = deserializeAddress(arbiterAddress).pubKeyHash;

    await fundAddress(provider, tenantAddress, "10"); // collateral
    await fundAddress(provider, tenantAddress, "200"); // funds (the deposit locks 50)
    await poll(
      () => provider.fetchAddressUTxOs(tenantAddress),
      (utxos) => utxos.length >= 2,
    );

    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: [],
      },
      provider,
    );
    const contract = new DepositEscrowContract({
      provider,
      network,
      wallet: tenantWallet,
      arbiterKeyHash,
    });

    // --- 1. The tenant locks the deposit --------------------------------
    const created = await contract.createDeposit({
      amountLovelace: DEPOSIT,
      landlordAddress,
      deadline: 1_893_456_000_000n,
    });
    await created.sign();
    await created.submit();
    await confirmed(provider, created.txHash);

    const escrowUtxo = await contract.getEscrowUtxo(created.txHash);
    expect(escrowUtxo, "the create-deposit tx should produce an escrow UTxO").toBeDefined();

    // --- 2. The tenant opens a dispute: the deposit stays locked --------
    const dispute = await contract.startDispute(escrowUtxo!, "tenant");
    await dispute.sign();
    await dispute.submit();
    await confirmed(provider, dispute.txHash);

    const disputed = await contract.readEscrowState();
    expect(disputed, "the escrow should still exist, now contested").toBeDefined();
    expect(disputed!.state).toBe("in_dispute");
    expect(disputed!.depositAmount).toBe(DEPOSIT);

    // --- 3. The landlord and the arbiter resolve it in the landlord's favour
    const landlordBefore = lovelaceOf(await provider.fetchAddressUTxOs(landlordAddress));

    const resolution = await contract.resolveDispute(disputed!.utxo, {
      toLandlord: true,
      signers: ["landlord", "arbiter"],
    });
    // Exactly the two chosen parties are declared as required signers.
    expect(resolution.prototype.body.required_signers).toHaveLength(2);

    await resolution.sign({ signers: [tenantWallet, landlordWallet, arbiterWallet] });
    await resolution.submit();
    await confirmed(provider, resolution.txHash);

    const landlordAfter = lovelaceOf(await provider.fetchAddressUTxOs(landlordAddress));
    expect(landlordAfter - landlordBefore).toBe(DEPOSIT);

    // The escrow is over: nothing is left at the escrow's address.
    expect(await contract.readEscrowState()).toBeUndefined();
  }, 300_000);

  it("refuses a resolution that carries a single signature", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const tenantWallet = freshWallet(provider);
    await tenantWallet.init();
    const tenantAddress = await tenantWallet.getChangeAddress();
    const landlordWallet = freshWallet(provider);
    await landlordWallet.init();
    const landlordAddress = await landlordWallet.getChangeAddress();
    const arbiterWallet = freshWallet(provider);
    await arbiterWallet.init();
    const arbiterKeyHash = deserializeAddress(await arbiterWallet.getChangeAddress()).pubKeyHash;

    await provider.addressTopup(tenantAddress, "10");
    await provider.addressTopup(tenantAddress, "10000");
    await poll(
      () => provider.fetchAddressUTxOs(tenantAddress),
      (utxos) => utxos.length >= 2,
    );

    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: [],
      },
      provider,
    );
    const contract = new DepositEscrowContract({
      provider,
      network,
      wallet: tenantWallet,
      arbiterKeyHash,
    });

    const created = await contract.createDeposit({
      amountLovelace: DEPOSIT,
      landlordAddress,
      deadline: 1_893_456_000_000n,
    });
    await created.sign();
    await created.submit();
    await confirmed(provider, created.txHash);
    const escrowUtxo = await contract.getEscrowUtxo(created.txHash);

    const dispute = await contract.startDispute(escrowUtxo!, "tenant");
    await dispute.sign();
    await dispute.submit();
    await confirmed(provider, dispute.txHash);
    const disputed = await contract.readEscrowState();

    // One signature is not a quorum: the builder refuses before building.
    await expect(
      contract.resolveDispute(disputed!.utxo, {
        toLandlord: true,
        signers: ["landlord"],
      }),
    ).rejects.toThrow(
      "a dispute resolution needs 2 of the 3 parties (landlord, tenant, arbiter); got 1",
    );
  }, 300_000);
});
