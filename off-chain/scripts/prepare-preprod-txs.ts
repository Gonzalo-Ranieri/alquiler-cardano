// Prepare (and optionally submit) the preprod transactions that are still
// missing: the B2 spend (`registerPayment`) and the B3 dispute
// (`startDispute` + `resolveDispute`).
//
// Everything here runs against the live preprod chain through Koios, which
// needs no API key — it is a Blockfrost-shaped read API with a
// `submittx` endpoint. The scripts are evaluated locally by MeshJS's offline
// Plutus evaluator before anything is sent, so a transaction that would be
// rejected by the validator never leaves this machine.
//
// Signing is the one thing that cannot be done from the outside: the wallet
// that owns the preprod funds is the tenant of both the escrow and the
// schedule, and its mnemonic is not in this repository. With it in the
// environment (MNEMONIC_TENANT, MNEMONIC_LANDLORD), this script signs and
// submits; without it, it prepares the transactions and prints exactly what
// each one is waiting for.
//
// Usage:
//   cd off-chain
//   npx tsx scripts/prepare-preprod-txs.ts            # prepare and report
//   npx tsx scripts/prepare-preprod-txs.ts --submit   # prepare, sign, submit
//
// Environment:
//   MNEMONIC_TENANT   mnemonic of the tenant (owns the funds; required to sign)
//   MNEMONIC_LANDLORD mnemonic of the landlord (second signature for B3)
//   MNEMONIC_ARBITER  mnemonic of the arbiter — an alternative second signature
//                     for B3. The arbiter only signs, it never spends, so it
//                     needs no funds at all.
//   ARBITER_KEY_HASH  the arbiter's key hash; defaults to the deployed one
import { KoiosProvider, MeshWallet } from "@meshsdk/core";

import { decodeEscrowDatum, DepositEscrowContract } from "../src/escrow.js";
import { PaymentContract } from "../src/payment.js";

const ARBITER_KEY_HASH =
  process.env.ARBITER_KEY_HASH ?? "1c9905666f79076e74a789770c25f4ab3624b3baee851db66b3b97b6";
const ESCROW_ADDRESS = "addr_test1wqrgjsuxau75z63aupd7zwpyzgjtdkfqwf59v7t9u8m39wqu2hxqw";
const PAYMENT_ADDRESS = "addr_test1wp6lzhf6uf5vqzpqgql5ky20394mtdj4dkk5wv6jsckp9mqgp0h0v";
const CREATE_DEPOSIT_TX = "20aa84d66b2dcd8c1efffbfb82047d1058f0b7ecd5c6c34afa74b600b7e10f85";

const submit = process.argv.includes("--submit");

function words(mnemonic: string | undefined): string[] | undefined {
  const trimmed = (mnemonic ?? "").trim();
  return trimmed === "" ? undefined : trimmed.split(/\s+/);
}

/**
 * A wallet that can pay and report its address but cannot sign — enough to
 * build and locally evaluate a transaction without the private key.
 */
function readOnlyWallet(address: string) {
  return {
    getChangeAddress: async () => address,
    signTx: async () => {
      throw new Error("this wallet cannot sign: no mnemonic was provided");
    },
  } as any;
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
  const tenantWords = words(process.env.MNEMONIC_TENANT);
  const landlordWords = words(process.env.MNEMONIC_LANDLORD);
  const arbiterWords = words(process.env.MNEMONIC_ARBITER);
  const provider = new KoiosProvider("preprod");

  // The tenant is the wallet that owns the preprod funds, so the payer has to
  // be it. Read the escrow's datum first to learn which address that is.
  const escrowUtxos = await provider.fetchAddressUTxOs(ESCROW_ADDRESS);
  const escrowUtxo = escrowUtxos.find((utxo) => utxo.output.plutusData !== undefined);
  if (escrowUtxo === undefined) throw new Error("no escrow found at the script address");
  const tenantAddress = decodeEscrowDatum(escrowUtxo, 0).tenant;

  // Without a mnemonic the wallet can still *read* (the builder needs the
  // payer's address and UTxOs to balance the transaction), it just cannot sign.
  const tenantWallet = tenantWords
    ? new MeshWallet({
        networkId: 0,
        fetcher: provider,
        submitter: provider,
        key: { type: "mnemonic", words: tenantWords },
      })
    : readOnlyWallet(tenantAddress);
  if (tenantWords !== undefined) await tenantWallet.init();

  const landlordWallet = landlordWords
    ? new MeshWallet({
        networkId: 0,
        fetcher: provider,
        submitter: provider,
        key: { type: "mnemonic", words: landlordWords },
      })
    : undefined;
  if (landlordWallet !== undefined) await landlordWallet.init();

  const arbiterWallet = arbiterWords
    ? new MeshWallet({
        networkId: 0,
        fetcher: provider,
        submitter: provider,
        key: { type: "mnemonic", words: arbiterWords },
      })
    : undefined;
  if (arbiterWallet !== undefined) await arbiterWallet.init();

  const escrow = new DepositEscrowContract({
    provider,
    network: "preprod",
    wallet: tenantWallet,
    arbiterKeyHash: ARBITER_KEY_HASH,
  });
  const payment = new PaymentContract({
    provider,
    network: "preprod",
    wallet: tenantWallet,
  });

  // ---------------- B3: open the dispute ---------------------------------
  const escrowState = await escrow.readEscrowState();
  if (escrowState === undefined) throw new Error("no escrow found at the script address");
  console.log(`escrow: ${escrowState.state}, ${escrowState.depositAmount} lovelace`);
  if (escrowState.state !== "active") {
    throw new Error(`the escrow is "${escrowState.state}", not "active" — nothing to open`);
  }

  const dispute = await escrow.startDispute(escrowState.utxo, "tenant");
  console.log(`\nB3 startDispute  tx ${dispute.txHash}`);
  console.log(`  required signers: ${JSON.stringify(dispute.prototype.body.required_signers)}`);

  const landlordAddress = escrowState.landlord;

  if (!submit) {
    console.log("\n  (prepare only — pass --submit to sign and send)");
    console.log(`  the tenant of this escrow is ${tenantAddress}`);
    console.log(`  the landlord of this escrow is ${landlordAddress}`);
    console.log(
      "  the resolution is not built here: it can only be built once the dispute is on chain",
    );
    await reportPayment(provider, payment, tenantWallet, tenantWords);
    return;
  } else {
    if (tenantWords === undefined) {
      throw new Error("MNEMONIC_TENANT is required to sign");
    }
    await dispute.sign();
    await dispute.submit();
    console.log("  submitted; waiting for inclusion");
    await waitForInclusion(provider, dispute.txHash);
  }

  // The resolution can only be built once the dispute is on chain: the payout
  // is tagged with the disputed UTxO's own OutputReference, and that
  // reference is the dispute transaction's hash — unknown until it lands.
  const disputed = await escrow.readEscrowState();
  if (disputed === undefined) throw new Error("the escrow vanished after the dispute was opened");
  if (disputed.state !== "in_dispute") {
    throw new Error(
      `expected the escrow to be "in_dispute", it is "${disputed.state}" — ` +
        "the resolution has to be built after the dispute transaction is on chain",
    );
  }

  // ---------------- B3: resolve it ---------------------------------------
  // The quorum is two of the three parties, and the party that receives the
  // deposit has to be one of the two that sign. Landlord + tenant resolves in
  // the landlord's favour; tenant + arbiter resolves in the tenant's.
  const signers: ("landlord" | "tenant" | "arbiter")[] = landlordWords
    ? ["landlord", "tenant"]
    : ["tenant", "arbiter"];
  const toLandlord = landlordWords !== undefined;
  const resolution = await escrow.resolveDispute(disputed.utxo, { toLandlord, signers });
  console.log(`\nB3 resolveDispute tx ${resolution.txHash}`);
  console.log(`  required signers: ${JSON.stringify(resolution.prototype.body.required_signers)}`);
  console.log(`  the deposit goes to the ${toLandlord ? "landlord" : "tenant"}`);
  if (!submit) {
    console.log(
      `  (prepare only — resolving with ${signers.join(" + ")}; ` +
        `${landlordWords ? "MNEMONIC_LANDLORD" : "MNEMONIC_ARBITER"} was not set)`,
    );
  } else {
    const second = landlordWords ? landlordWallet : arbiterWallet;
    if (second === undefined) {
      throw new Error(
        "the resolution needs two of the three parties: set MNEMONIC_LANDLORD or MNEMONIC_ARBITER",
      );
    }
    await resolution.sign({ signers: [tenantWallet, second] });
    await resolution.submit();
    console.log("  submitted; waiting for inclusion");
    await waitForInclusion(provider, resolution.txHash);
  }

  // ---------------- B2: register a payment -------------------------------
  await reportPayment(provider, payment, tenantWallet, tenantWords);
}

/**
 * Build the B2 payment against the schedule on chain and report it. The
 * transaction's hash moves with `paid_at`, so it is rebuilt for every
 * attempt; the validity range it carries is only open for a couple of
 * minutes, so it has to be submitted right after it is built.
 */
async function reportPayment(
  provider: KoiosProvider,
  payment: PaymentContract,
  tenantWallet: any,
  tenantWords: string[] | undefined,
): Promise<void> {
  const scripts = payment.getScripts({ txHash: CREATE_DEPOSIT_TX, outputIndex: 1 });
  const schedule = await payment.readState(scripts);
  if (schedule === undefined) throw new Error("no schedule found at the payment script address");
  console.log(
    `\nB2 schedule: tenant ${schedule.tenant}, landlord ${schedule.landlord}, ` +
      `${schedule.amount} lovelace, period ${schedule.period} ms, next due ${new Date(schedule.nextDue).toISOString()}`,
  );
  const paidAt = Date.now();
  const registration = await payment.registerPayment(schedule.utxo, scripts, { paidAt });
  console.log(`B2 registerPayment tx ${registration.txHash}`);
  console.log(`  paid_at ${paidAt} (${new Date(paidAt).toISOString()})`);
  console.log(
    "  the payment is valid only while its validity range is open — submit it within a couple of minutes of building it",
  );
  if (submit) {
    if (tenantWords === undefined) throw new Error("MNEMONIC_TENANT is required to sign");
    await registration.sign();
    await registration.submit();
    console.log("  submitted; waiting for inclusion");
    await waitForInclusion(provider, registration.txHash);
  }
}

main().catch((error) => {
  console.error("FAILED:", (error as Error).message);
  process.exit(1);
});
