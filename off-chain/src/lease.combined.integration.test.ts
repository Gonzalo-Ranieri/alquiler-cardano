import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import { DepositEscrowContract } from "./escrow.js";
import { resolveNetwork } from "./node.js";
import { PaymentContract } from "./payment.js";
import { fundAddress } from "./test-support/funding.js";

// Staging-integration-audit (test/staging-integration-audit): a single devnet
// session exercising one lease's deposit escrow AND periodic-payment schedule
// together — the kind of cross-flow run that two people building B1/C1 and
// B2/C2 in parallel, against the same on-chain contracts, never actually did
// live against each other before this merged into staging.
//
// Flow, all against the SAME tenant/landlord pair (one lease):
//   1. create deposit               (C1.1 — escrow.ts)
//   2. create payment schedule      (C2.1 — payment.ts)
//   3. register one periodic payment (C2.1 — payment.ts)
//   4. register a second periodic payment, to show the schedule keeps
//      advancing independently of the escrow
//
// Release/refund of the deposit (ticket C1.2 — the off-chain builder for
// `ReleaseToLandlord`/`RefundToTenant`) has NOT landed as of this audit: only
// `DepositEscrowContract.createDeposit` exists (see escrow.ts — there is no
// `releaseToLandlord`/`refundToTenant` method to call). That is an expected,
// pre-existing gap, not something this test works around: it stops after
// asserting the escrow UTxO is still sitting `Active` at the script address
// (untouched by the payment flow) rather than attempting a release/refund.
// Full three-validator interaction (the dispute multisig, ticket B3) does not
// exist yet either and is intentionally out of scope here — see the ticket.
//
// Gated exactly like every other *.integration.test.ts in this package: runs
// only when a devnet is reachable (INDEXER_URL) and the on-chain blueprint has
// been bundled; otherwise `describe.skip` keeps `just test` green with no
// devnet. (This audit could not bring up a live Yaci devnet in its sandbox —
// see the audit PR description — so this file is written and type-checked but
// has not itself executed end-to-end against a real chain.)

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
  "One lease: deposit escrow + periodic payments together on a Yaci devnet",
  () => {
    it("creates a deposit and a payment schedule for the same lease, then registers two payments", async () => {
      const provider = new YaciProvider(indexerUrl, adminUrl);

      // One tenant, one landlord — the SAME pair for both the escrow and the
      // payment schedule, as a real lease would have.
      const tenantWallet = freshWallet(provider);
      await tenantWallet.init();
      const tenantAddress = await tenantWallet.getChangeAddress();

      const landlordWallet = freshWallet(provider);
      await landlordWallet.init();
      const landlordAddress = await landlordWallet.getChangeAddress();

      await fundAddress(provider, tenantAddress, "10"); // collateral
      await fundAddress(provider, tenantAddress, "200"); // funds (deposit 50 + rent 2)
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

      // --- 1. Create the deposit escrow (C1.1) ---------------------------
      const escrow = new DepositEscrowContract({
        provider,
        network,
        wallet: tenantWallet,
        arbiterKeyHash: ARBITER_KEY_HASH,
      });
      const deadline = BigInt(Date.now() + 365 * 24 * 60 * 60 * 1000); // ~1 year out
      const depositAmount = 50_000_000n;

      const depositBuilt = await escrow.createDeposit({
        amountLovelace: depositAmount,
        landlordAddress,
        deadline,
      });
      await depositBuilt.sign();
      await depositBuilt.submit();
      await confirmed(provider, depositBuilt.txHash);

      const escrowUtxo = await escrow.getEscrowUtxo(depositBuilt.txHash);
      expect(escrowUtxo, "the create-deposit tx should produce an escrow UTxO").toBeDefined();
      expect(escrowUtxo!.output.address).toBe(escrow.scriptAddress);

      // --- 2. Create the periodic-payment schedule (C2.1), same lease ----
      const payment = new PaymentContract({ provider, network, wallet: tenantWallet });
      const now = Date.now();
      const period = 30 * 24 * 60 * 60 * 1000; // 30 days, matches spec/payment.md's example
      const rentAmount = 2_000_000n;

      const { built: scheduleBuilt, scripts } = await payment.createSchedule({
        tenant: tenantAddress,
        landlord: landlordAddress,
        asset: { policyId: "", assetName: "" }, // lovelace
        amount: rentAmount,
        period,
        nextDue: now - 1_000, // payable immediately
      });
      await scheduleBuilt.sign();
      await scheduleBuilt.submit();
      await confirmed(provider, scheduleBuilt.txHash);

      const initialSchedule = await poll(
        () => payment.readState(scripts),
        (state) => state !== undefined,
      );
      expect(initialSchedule, "the create-schedule tx should produce a state UTxO").toBeDefined();
      expect(initialSchedule!.payments).toHaveLength(0);

      // --- 3. Register the first periodic payment (C2.1), same lease -----
      const firstLandlordBefore = (await provider.fetchAddressUTxOs(landlordAddress)).reduce(
        (sum, u) =>
          sum + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"),
        0n,
      );

      const firstPay = await payment.registerPayment(initialSchedule!.utxo, scripts, {
        paidAt: now,
      });
      await firstPay.sign();
      await firstPay.submit();
      await confirmed(provider, firstPay.txHash);

      const afterFirst = await poll(
        () => payment.readState(scripts),
        (state) => state?.payments.length === 1,
      );
      expect(afterFirst!.payments).toHaveLength(1);

      const firstLandlordAfter = (await provider.fetchAddressUTxOs(landlordAddress)).reduce(
        (sum, u) =>
          sum + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"),
        0n,
      );
      expect(firstLandlordAfter - firstLandlordBefore).toBe(rentAmount);

      // --- 4. Register a second periodic payment, same period ------------
      // The second payment stays in the *current* period (paid_at is inside
      // the open window `next_due - period .. next_due`), rather than
      // jumping to the next period. It cannot be dated to the next period:
      // the builder derives the tx validity range from `paidAt`
      // (`[paidAt - slack, paidAt + 2min]`), so a future `paid_at` produces a
      // validity range that lies entirely ahead of the chain tip, and the
      // ledger refuses the transaction. Paying twice inside one period is
      // what the protocol allows (`paid_at >= next_due - period`); the period
      // advance is driven by the payment count, not by the timestamp.
      const secondPaidAt = now;
      const secondPay = await payment.registerPayment(afterFirst!.utxo, scripts, {
        paidAt: secondPaidAt,
      });
      await secondPay.sign();
      await secondPay.submit();
      await confirmed(provider, secondPay.txHash);

      const afterSecond = await poll(
        () => payment.readState(scripts),
        (state) => state?.payments.length === 2,
      );
      expect(afterSecond!.payments).toHaveLength(2);
      expect(afterSecond!.nextDue).toBe(afterFirst!.nextDue + period);

      // --- 5. The escrow is untouched by the payment flow -----------------
      // No release/refund builder exists yet (C1.2 — see this file's header
      // comment), so the only thing left to assert is that the two flows for
      // this lease are independent: the deposit is still sitting Active at
      // the escrow script address, for exactly the amount it was created
      // with, after two unrelated payment-schedule transactions.
      const escrowAfterPayments = await escrow.getEscrowUtxo(depositBuilt.txHash);
      expect(escrowAfterPayments).toBeDefined();
      expect(escrowAfterPayments!.output.amount.find((a) => a.unit === "lovelace")?.quantity).toBe(
        depositAmount.toString(),
      );

      // Full 3-validator interaction (the dispute multisig, ticket B3) does
      // not exist on-chain yet, so it is intentionally not exercised here.
    }, 300_000);
  },
);
