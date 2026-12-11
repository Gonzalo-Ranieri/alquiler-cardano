import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import { resolveNetwork } from "./node.js";
import { PaymentContract } from "./payment.js";
import { fundAddress } from "./test-support/funding.js";

// C2.3 end-to-end coverage: create → register payment → check arrears on a
// real local devnet (Yaci DevKit). Gated so `just test` stays green without a
// devnet: it runs only when INDEXER_URL is set and the blueprint is bundled.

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

(canRun ? describe : describe.skip)(
  "periodic payments on a Yaci devnet",
  () => {
    it("creates a schedule, registers a payment, and flags arrears", async () => {
      const provider = new YaciProvider(indexerUrl, adminUrl);
      const wallet = freshWallet(provider);
      await wallet.init();
      const tenant = await wallet.getChangeAddress();

      const landlordWallet = freshWallet(provider);
      await landlordWallet.init();
      const landlord = await landlordWallet.getChangeAddress();

      // Two UTxOs: one seed, one collateral.
      await fundAddress(provider, tenant, "10");
      await fundAddress(provider, tenant, "10000");
      await poll(
        () => provider.fetchAddressUTxOs(tenant),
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
      const contract = new PaymentContract({ provider, network, wallet });

      // Payable now: next_due is just in the past.
      const now = Date.now();
      const terms = {
        tenant,
        landlord,
        asset: { policyId: "", assetName: "" },
        amount: 2_000_000n,
        // An hour keeps the "not in arrears" assertion independent of how long
        // the devnet round-trip takes.
        period: 3_600_000,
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

      const before = lovelaceOf(await provider.fetchAddressUTxOs(landlord));
      // The payee defaults to the datum's landlord.
      const pay = await contract.registerPayment(initial!.utxo, scripts, {
        paidAt: now,
      });
      await pay.sign();
      await pay.submit();
      await confirmed(provider, pay.txHash);

      const paid = await poll(
        () => contract.readState(scripts),
        (state) => state?.payments.length === 1,
      );
      expect(paid, "the payment should recreate the state UTxO").toBeDefined();
      expect(paid!.payments).toHaveLength(1);
      expect(paid!.nextDue).toBe(now - 1_000 + terms.period);
      expect(paid!.inArrears).toBe(false);
      const after = lovelaceOf(await provider.fetchAddressUTxOs(landlord));
      expect(after - before).toBe(terms.amount);

      // A second schedule is already overdue, so it can be flagged.
      const overdueNow = Date.now();
      const { built: createOverdue, scripts: overdueScripts } =
        await contract.createSchedule({
          ...terms,
          nextDue: overdueNow - 60_000,
        });
      await createOverdue.sign();
      await createOverdue.submit();
      await confirmed(provider, createOverdue.txHash);

      const overdue = await poll(
        () => contract.readState(overdueScripts),
        (state) => state !== undefined,
      );
      expect(overdue, "the overdue schedule should exist").toBeDefined();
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
