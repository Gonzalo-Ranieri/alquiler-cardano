// Plan B for the "one real transaction per validator" rule: instead of
// recovering the lost tenant mnemonic of the existing deployment, stand up a
// brand-new lease — new escrow, new payment schedule — with two freshly
// generated wallets this script funds and controls end to end. Covers all
// four validators in one run: deposit_escrow (B1 createDeposit, B3
// startDispute + resolveDispute) and payment (B2 createSchedule mint,
// registerPayment spend).
//
// Because the escrow shares its script address with any other lease already
// deployed under the same arbiter (see spec/escrow.md, "Known limitation"),
// this script always reads its own escrow back with readEscrowState's
// {tenant, landlord} filter — never the unfiltered call — so it can never
// pick up the old, unrelated escrow that's still sitting at that address.
//
// The new landlord IS the second dispute signer here, so no arbiter mnemonic
// is needed anywhere in this path.
//
// Usage:
//   cd off-chain
//   node scripts/gen-wallet.mjs tenant     # generate + fund via the faucet:
//                                           # https://docs.cardano.org/cardano-testnets/tools/faucet
//   node scripts/gen-wallet.mjs landlord   # generate (no funding needed)
//   MNEMONIC_TENANT="…" MNEMONIC_LANDLORD="…" npx tsx scripts/run-fresh-preprod-lease.ts
//   # add --submit once the output above looks right
//
// Environment:
//   MNEMONIC_TENANT    mnemonic of the new, faucet-funded tenant wallet (required)
//   MNEMONIC_LANDLORD  mnemonic of the new landlord wallet (required)
//   ARBITER_KEY_HASH   defaults to the deployed one — do not change it, the
//                      escrow's script address (and so its address on chain)
//                      depends on it
//   DEPOSIT_LOVELACE   defaults to 5_000_000 (5 ADA) — keep it well under the
//                      faucet's grant so fees and the schedule don't run the
//                      tenant wallet dry
import { KoiosProvider, MeshWallet } from "@meshsdk/core";

import { DepositEscrowContract } from "../src/escrow.js";
import { PaymentContract } from "../src/payment.js";

const ARBITER_KEY_HASH =
  process.env.ARBITER_KEY_HASH ?? "1c9905666f79076e74a789770c25f4ab3624b3baee851db66b3b97b6";
const DEPOSIT_LOVELACE = BigInt(process.env.DEPOSIT_LOVELACE ?? 5_000_000);
const RENT_LOVELACE = 1_000_000n;
const RENT_PERIOD_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const submit = process.argv.includes("--submit");

function words(mnemonic: string | undefined): string[] {
  const trimmed = (mnemonic ?? "").trim();
  if (trimmed === "") {
    throw new Error("missing mnemonic — see this script's header comment for the two required env vars");
  }
  return trimmed.split(/\s+/);
}

async function waitForInclusion(provider: KoiosProvider, txHash: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const utxos = await provider.fetchUTxOs(txHash);
      if (utxos.length > 0) return;
    } catch {
      // not indexed yet
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(`transaction ${txHash} was not confirmed on preprod in time`);
}

async function main(): Promise<void> {
  const provider = new KoiosProvider("preprod");

  const tenantWallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: words(process.env.MNEMONIC_TENANT) },
  });
  await tenantWallet.init();
  const tenantAddress = await tenantWallet.getChangeAddress();

  const landlordWallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: words(process.env.MNEMONIC_LANDLORD) },
  });
  await landlordWallet.init();
  const landlordAddress = await landlordWallet.getChangeAddress();

  if (tenantAddress === landlordAddress) {
    throw new Error("MNEMONIC_TENANT and MNEMONIC_LANDLORD must be two different wallets");
  }

  console.log(`tenant:   ${tenantAddress}`);
  console.log(`landlord: ${landlordAddress}`);

  const escrow = new DepositEscrowContract({
    provider,
    network: "preprod",
    wallet: tenantWallet,
    arbiterKeyHash: ARBITER_KEY_HASH,
  });
  const payment = new PaymentContract({ provider, network: "preprod", wallet: tenantWallet });

  // Filter every read by this lease's own parties — the escrow's script
  // address is shared with any older lease still deployed under the same
  // arbiter (see this file's header comment).
  const selfFilter = { tenant: tenantAddress, landlord: landlordAddress };

  const alreadyThere = await escrow.readEscrowState(selfFilter);
  if (alreadyThere !== undefined) {
    console.log(`\nescrow for this tenant/landlord pair already exists: ${alreadyThere.utxo.input.txHash}`);
    console.log("re-run from the dispute step below by hand if you need to resume — not handled here.");
    return;
  }

  // ---------------- B1: create the deposit --------------------------------
  const deadline = BigInt(Date.now() + 365 * 24 * 60 * 60 * 1000); // +1 year
  const deposit = await escrow.createDeposit({
    amountLovelace: DEPOSIT_LOVELACE,
    landlordAddress,
    deadline,
  });
  console.log(`\nB1 createDeposit tx ${deposit.txHash}`);
  if (!submit) {
    console.log("  (prepare only — pass --submit to sign and send everything below too)");
    console.log(
      `  fund ${tenantAddress} from the preprod faucet first if you haven't: ` +
        "https://docs.cardano.org/cardano-testnets/tools/faucet",
    );
    return; // Every later step depends on this one landing on chain first.
  }
  await deposit.sign();
  await deposit.submit();
  console.log("  submitted; waiting for inclusion");
  await waitForInclusion(provider, deposit.txHash);

  // ---------------- B2 (mint): create the payment schedule -----------------
  const { built: scheduleTx, scripts } = await payment.createSchedule({
    tenant: tenantAddress,
    landlord: landlordAddress,
    asset: { policyId: "", assetName: "" }, // lovelace
    amount: RENT_LOVELACE,
    period: RENT_PERIOD_MS,
    nextDue: Date.now() + RENT_PERIOD_MS,
  });
  await scheduleTx.sign();
  await scheduleTx.submit();
  console.log(`\nB2 createSchedule tx ${scheduleTx.txHash}`);
  console.log(`  policy id ${scripts.policyId}`);
  console.log(`  payment address ${scripts.paymentAddress}`);
  console.log("  submitted; waiting for inclusion");
  await waitForInclusion(provider, scheduleTx.txHash);

  // ---------------- B2 (spend): register a payment -------------------------
  const schedule = await payment.readState(scripts);
  if (schedule === undefined) throw new Error("schedule vanished right after creation");
  const paidAt = Date.now();
  const registration = await payment.registerPayment(schedule.utxo, scripts, { paidAt });
  await registration.sign();
  await registration.submit();
  console.log(`\nB2 registerPayment tx ${registration.txHash}`);
  console.log("  submitted; waiting for inclusion");
  await waitForInclusion(provider, registration.txHash);

  // ---------------- B3: open the dispute -----------------------------------
  const active = await escrow.readEscrowState(selfFilter);
  if (active === undefined) throw new Error("escrow vanished right after creation");
  const dispute = await escrow.startDispute(active.utxo, "tenant");
  await dispute.sign();
  await dispute.submit();
  console.log(`\nB3 startDispute tx ${dispute.txHash}`);
  console.log("  submitted; waiting for inclusion");
  await waitForInclusion(provider, dispute.txHash);

  // ---------------- B3: resolve it (landlord + tenant, no arbiter) --------
  const disputed = await escrow.readEscrowState(selfFilter);
  if (disputed === undefined) throw new Error("escrow vanished after the dispute was opened");
  const resolution = await escrow.resolveDispute(disputed.utxo, {
    toLandlord: true,
    signers: ["landlord", "tenant"],
  });
  await resolution.sign({ signers: [tenantWallet, landlordWallet] });
  await resolution.submit();
  console.log(`\nB3 resolveDispute tx ${resolution.txHash}`);
  console.log("  submitted; waiting for inclusion");
  await waitForInclusion(provider, resolution.txHash);

  console.log("\nAll four validators now have a real preprod transaction under this lease.");
}

main().catch((error) => {
  console.error("FAILED:", (error as Error).message);
  process.exit(1);
});
