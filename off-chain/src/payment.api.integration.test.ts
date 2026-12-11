import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  ForgeScript,
  MeshWallet,
  mint,
  output,
  resolveNativeScriptHash,
  stringToHex,
  TxBuilder,
  YaciProvider,
  deserializeAddress,
  type NativeScript,
  type NetworkInput,
} from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import { resolveNetwork } from "./node.js";
import { PaymentContract } from "./payment.js";
import { fundAddress } from "./test-support/funding.js";

// API-level devnet exercise (not just the happy path): the public
// PaymentContract surface plus the on-chain guards that only a real ledger
// can prove. Runs only when a devnet and the blueprint are available.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function poll<T>(
  fn: () => Promise<T>,
  ok: (value: T) => boolean,
  tries = 60,
  ms = 1_000,
): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for the devnet to reach the expected state");
}

async function confirmed(
  provider: YaciProvider,
  txHash: string,
  tries = 60,
  ms = 1_000,
): Promise<void> {
  let lastError: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const utxos = await provider.fetchUTxOs(txHash);
      if (utxos.length > 0) return;
    } catch (err) {
      lastError = err;
    }
    await wait(ms);
  }
  throw new Error(
    `tx ${txHash} was not confirmed on the devnet in time` +
      (lastError ? `: ${String(lastError)}` : ""),
  );
}

function lovelaceOf(
  utxos: { output: { amount: { unit: string; quantity: string }[] } }[],
): bigint {
  return utxos.reduce((sum, utxo) => {
    const lovelace = utxo.output.amount.find((asset) => asset.unit === "lovelace");
    return sum + BigInt(lovelace?.quantity ?? "0");
  }, 0n);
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

/** Mint a native test asset to `tenant` with a one-signature native script. */
async function mintTestAsset(
  provider: YaciProvider,
  network: NetworkInput,
  wallet: MeshWallet,
  tenant: string,
  name: string,
  amount: bigint,
) {
  const { pubKeyHash } = deserializeAddress(tenant);
  const nativeScript: NativeScript = { type: "sig", keyHash: pubKeyHash };
  const policyId = resolveNativeScriptHash(nativeScript);
  const assetName = stringToHex(name);
  const unit = policyId + assetName;
  const builder = new TxBuilder({ network, provider });

  const built = await builder.build(
    [
      mint.native({
        script: ForgeScript.fromNativeScript(nativeScript),
        assets: { [assetName]: amount },
      }),
      output({ address: tenant, value: { [unit]: amount }, label: "rent-asset" }),
    ],
    { payer: wallet },
  );
  await built.sign();
  await built.submit();
  await confirmed(provider, built.txHash);
  return { policyId, assetName, unit };
}

(canRun ? describe : describe.skip)(
  "PaymentContract API on a Yaci devnet",
  () => {
    it("enforces the guards and moves a native asset", async () => {
      const provider = new YaciProvider(indexerUrl, adminUrl);

      const tenantWallet = freshWallet(provider);
      await tenantWallet.init();
      const tenant = await tenantWallet.getChangeAddress();

      const landlordWallet = freshWallet(provider);
      await landlordWallet.init();
      const landlord = await landlordWallet.getChangeAddress();

      // A funded wallet that is not the tenant: its input must not authorise
      // a payment for the tenant's schedule.
      const bystanderWallet = freshWallet(provider);
      await bystanderWallet.init();
      const bystander = await bystanderWallet.getChangeAddress();

      await fundAddress(provider, tenant, "10");
      await fundAddress(provider, tenant, "10000");
      await fundAddress(provider, bystander, "10");
      await fundAddress(provider, bystander, "1000");
      await poll(() => provider.fetchAddressUTxOs(tenant), (u) => u.length >= 2);
      await poll(
        () => provider.fetchAddressUTxOs(bystander),
        (u) => u.length >= 2,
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
      const contract = new PaymentContract({ provider, network, wallet: tenantWallet });
      const bystanderContract = new PaymentContract({
        provider,
        network,
        wallet: bystanderWallet,
      });

      // 1. Script derivation is deterministic and seed-specific.
      const scriptsA = contract.getScripts({
        txHash: "00".repeat(32),
        outputIndex: 0,
      });
      const scriptsB = contract.getScripts({
        txHash: "11".repeat(32),
        outputIndex: 1,
      });
      expect(scriptsA.policyId).not.toBe(scriptsB.policyId);
      expect(scriptsA.paymentAddress).not.toBe(scriptsB.paymentAddress);

      // 2. Reading a schedule that was never created is not an error.
      await expect(contract.readState(scriptsA)).resolves.toBeUndefined();

      // 3. Create a lovelace schedule.
      const now = Date.now();
      // An hour keeps the "not in arrears" assertion independent of how long
      // the devnet round-trip takes.
      const period = 3_600_000;
      const terms = {
        tenant,
        landlord,
        asset: { policyId: "", assetName: "" },
        amount: 2_000_000n,
        period,
        nextDue: now - 1_000,
      };
      const { built: create, scripts } = await contract.createSchedule(terms);
      await create.sign();
      await create.submit();
      await confirmed(provider, create.txHash);

      const initial = await poll(
        () => contract.readState(scripts),
        (state) => state !== undefined,
      );
      expect(initial, "create should produce a state UTxO").toBeDefined();
      expect(initial!.payments).toHaveLength(0);
      expect(initial!.nextDue).toBe(terms.nextDue);

      // 4. Wrong landlord: the datum's landlord is authoritative.
      await expect(
        contract.registerPayment(initial!.utxo, scripts, {
          landlord: tenant,
          paidAt: Date.now(),
        }),
      ).rejects.toThrow(/landlord does not match/);

      // 5. Too early: the period has not opened yet.
      await expect(
        contract.registerPayment(initial!.utxo, scripts, {
          paidAt: terms.nextDue - period - 1,
        }),
      ).rejects.toThrow(/before the current period/);

      // 6. Wrong payer: a funded wallet that does not own the tenant's key
      //    cannot authorise the payment.
      await expect(
        bystanderContract.registerPayment(initial!.utxo, scripts, {
          paidAt: Date.now(),
        }),
      ).rejects.toThrow(/script evaluation failed|Error evaluated/);

      // 7. Not a state UTxO: a wallet UTxO is not at the payment address.
      const walletUtxo = (await provider.fetchAddressUTxOs(tenant))[0]!;
      await expect(
        contract.registerPayment(walletUtxo, scripts, {
          paidAt: Date.now(),
        }),
      ).rejects.toThrow(/state UTxO is not at/);

      // 8. Happy path: pay, then read the appended receipt.
      const before = lovelaceOf(await provider.fetchAddressUTxOs(landlord));
      // The payee defaults to the datum's landlord.
      const pay = await contract.registerPayment(initial!.utxo, scripts, {
        paidAt: Date.now(),
      });
      await pay.sign();
      await pay.submit();
      await confirmed(provider, pay.txHash);

      const paid = await poll(
        () => contract.readState(scripts),
        (state) => state?.payments.length === 1,
      );
      expect(paid!.payments).toHaveLength(1);
      expect(paid!.nextDue).toBe(terms.nextDue + period);
      expect(paid!.inArrears).toBe(false);
      const after = lovelaceOf(await provider.fetchAddressUTxOs(landlord));
      expect(after - before).toBe(terms.amount);

      // 9. Native asset: mint a token, schedule rent in it, pay it, and check
      //    the landlord actually received the token.
      const mintAt = Date.now();
      const { policyId, assetName, unit } = await mintTestAsset(
        provider,
        network,
        tenantWallet,
        tenant,
        "RENT",
        1_000n,
      );
      const nativeTerms = {
        tenant,
        landlord,
        asset: { policyId, assetName },
        amount: 10n,
        period,
        nextDue: mintAt - 1_000,
      };
      const { built: nativeCreate, scripts: nativeScripts } =
        await contract.createSchedule(nativeTerms);
      await nativeCreate.sign();
      await nativeCreate.submit();
      await confirmed(provider, nativeCreate.txHash);

      const nativeInitial = await poll(
        () => contract.readState(nativeScripts),
        (state) => state !== undefined,
      );
      expect(nativeInitial!.asset).toEqual({ policyId, assetName });

      const nativePay = await contract.registerPayment(
        nativeInitial!.utxo,
        nativeScripts,
        { paidAt: Date.now() },
      );
      await nativePay.sign();
      await nativePay.submit();
      await confirmed(provider, nativePay.txHash);

      const nativePaid = await poll(
        () => contract.readState(nativeScripts),
        (state) => state?.payments.length === 1,
      );
      expect(nativePaid!.payments).toHaveLength(1);
      expect(nativePaid!.amount).toBe(10n);

      const landlordUtxos = await provider.fetchAddressUTxOs(landlord);
      const received = landlordUtxos
        .flatMap((utxo) => utxo.output.amount)
        .filter((asset) => asset.unit === unit)
        .reduce((sum, asset) => sum + BigInt(asset.quantity), 0n);
      expect(received).toBe(10n);

      // 10. Arrears: an overdue schedule can be flagged, and the state reads
      //     it back.
      const overdueAt = Date.now();
      const { built: overdueCreate, scripts: overdueScripts } =
        await contract.createSchedule({ ...terms, nextDue: overdueAt - 60_000 });
      await overdueCreate.sign();
      await overdueCreate.submit();
      await confirmed(provider, overdueCreate.txHash);

      const overdue = await poll(
        () => contract.readState(overdueScripts),
        (state) => state !== undefined,
      );
      expect(overdue!.inArrears).toBe(true);

      const flag = await contract.checkArrears(overdue!.utxo, overdueScripts);
      await flag.sign();
      await flag.submit();
      await confirmed(provider, flag.txHash);

      const flagged = await poll(
        () => contract.readState(overdueScripts),
        (state) => state?.arrears === true,
      );
      expect(flagged!.arrears).toBe(true);
    }, 300_000);
  },
);
