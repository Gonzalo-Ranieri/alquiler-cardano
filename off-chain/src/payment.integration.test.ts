import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import { resolveNetwork } from "./node.js";
import { PaymentContract } from "./payment.js";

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
      await provider.addressTopup(tenant, "10");
      await provider.addressTopup(tenant, "10000");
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
        period: 60_000,
        nextDue: now - 1_000,
      };

      const { built: create, scripts } = await contract.createSchedule(terms);
      await create.sign();
      await create.submit();
      await confirmed(provider, create.txHash);

      const initial = await contract.readState(scripts);
      expect(initial, "create should produce a state UTxO").toBeDefined();
      expect(initial!.payments).toHaveLength(0);

      const pay = await contract.registerPayment(initial!.utxo, scripts, {
        landlord,
        paidAt: now,
      });
      await pay.sign();
      await pay.submit();
      await confirmed(provider, pay.txHash);

      const paid = await contract.readState(scripts);
      expect(paid, "the payment should recreate the state UTxO").toBeDefined();
      expect(paid!.payments).toHaveLength(1);
      expect(paid!.nextDue).toBe(now - 1_000 + 60_000);
      expect(paid!.inArrears).toBe(false);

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

      const overdue = await contract.readState(overdueScripts);
      expect(overdue, "the overdue schedule should exist").toBeDefined();
      expect(overdue!.inArrears).toBe(true);

      const flag = await contract.checkArrears(overdue!.utxo, overdueScripts);
      await flag.sign();
      await flag.submit();
      await confirmed(provider, flag.txHash);

      const flagged = await contract.readState(overdueScripts);
      expect(flagged!.arrears).toBe(true);
    }, 300_000);
  },
);
