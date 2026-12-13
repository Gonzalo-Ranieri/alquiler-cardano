// Close out the two still-missing preprod transactions now that the
// tenant mnemonic has been recovered — but there is no usable second
// signature for the *existing* escrow (neither the original landlord's nor
// the arbiter's mnemonic was ever saved). Rather than wait on either:
//
//   B2 registerPayment — runs directly against the EXISTING payment
//     schedule, with the recovered tenant. No ambiguity: each schedule has
//     its own, uniquely-seeded script address (see payment.ts), so there is
//     only ever one schedule to find.
//
//   B3 startDispute + resolveDispute — the *existing* escrow can't be
//     resolved (no landlord/arbiter key), so this creates a brand-new
//     escrow under the same tenant (who already has the funds — no faucet
//     wait) and a freshly generated landlord, and disputes/resolves THAT
//     one instead. The landlord address is a field of the datum, not a
//     validator parameter, so this new escrow lands at the exact same
//     script address as the old one (same arbiter key = same address).
//     Every read of it goes through readEscrowState's {tenant, landlord}
//     filter so it can never be confused with the old escrow, which has a
//     different landlord (see escrow.ts, and spec/escrow.md's "Known
//     limitation").
//
// B2 always runs first and on its own: a problem in the B3/new-escrow path
// below can no longer leave B2 undone (see docs/gonza-read.md discussion —
// the previous script, prepare-preprod-txs.ts, ran B3 before B2 and had no
// guard against exactly that).
//
// Usage:
//   cd off-chain
//   node scripts/gen-wallet.mjs landlord    # only this one is new; no funding needed
//   MNEMONIC_TENANT="…" MNEMONIC_LANDLORD="…" npx tsx scripts/finish-preprod-txs.ts
//   # review the output, then:
//   MNEMONIC_TENANT="…" MNEMONIC_LANDLORD="…" npx tsx scripts/finish-preprod-txs.ts --submit
//
// Environment:
//   MNEMONIC_TENANT    the recovered tenant mnemonic (owns the preprod funds)
//   MNEMONIC_LANDLORD  a freshly generated landlord mnemonic (gen-wallet.mjs) — needs no funds
//   ARBITER_KEY_HASH   defaults to the deployed one — never change it, the
//                      escrow's address depends on it
//   DEPOSIT_LOVELACE   defaults to 5_000_000 (5 ADA) for the new escrow
import { BlockfrostProvider, KoiosProvider, MeshWallet } from "@meshsdk/core";

import { DepositEscrowContract } from "../src/escrow.js";
import { createProvider } from "../src/node.js";
import { PaymentContract } from "../src/payment.js";

const ARBITER_KEY_HASH =
  process.env.ARBITER_KEY_HASH ?? "1c9905666f79076e74a789770c25f4ab3624b3baee851db66b3b97b6";
const CREATE_DEPOSIT_TX = "20aa84d66b2dcd8c1efffbfb82047d1058f0b7ecd5c6c34afa74b600b7e10f85";
const DEPOSIT_LOVELACE = BigInt(process.env.DEPOSIT_LOVELACE ?? 5_000_000);

const submit = process.argv.includes("--submit");

/**
 * Koios needs no API key at all, so it's the default — but its submit
 * endpoint can have its own outages independent of the chain itself (seen on
 * 2026-12-13: `TxCmdTxSubmitConnectionError`, Koios's own backend failing to
 * reach its node — nothing to do with the transaction). Set DEMETER_API_KEY
 * to route through Demeter's Blockfrost-compatible API instead, as a
 * different backend entirely.
 */
function makeProvider(): KoiosProvider | BlockfrostProvider {
  const demeterKey = process.env.DEMETER_API_KEY;
  if (demeterKey === undefined || demeterKey.trim() === "") {
    return new KoiosProvider("preprod");
  }
  console.log("(using Demeter instead of Koios — DEMETER_API_KEY is set)");
  return createProvider({
    kind: "blockfrost",
    url: "https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0",
    apiKey: demeterKey,
  }) as BlockfrostProvider;
}

function words(mnemonic: string | undefined): string[] {
  const trimmed = (mnemonic ?? "").trim();
  if (trimmed === "") {
    throw new Error("missing mnemonic — set MNEMONIC_TENANT and MNEMONIC_LANDLORD");
  }
  return trimmed.split(/\s+/);
}

/**
 * `readEscrowState`'s address-UTxO query can lag behind the chain in either
 * direction: too fresh (the just-created escrow isn't visible yet — "escrow
 * vanished right after creation") or too stale (the pre-dispute "active" UTxO
 * is still what's cached right after `startDispute` lands, even though
 * `waitForInclusion` — a *tx-hash* query — already confirmed it). Building
 * `resolveDispute` off a stale read spends an already-consumed UTxO, which
 * the ledger rejects outright (BadInputsUTxO / NoCollateralInputs /
 * ValueNotConservedUTxO — this is not a validator or signing problem).
 * Poll until the state we actually expect shows up, rather than trusting the
 * very next read.
 */
async function waitForEscrowState(
  escrow: DepositEscrowContract,
  filter: { tenant: string; landlord: string },
  expected: string,
): Promise<Awaited<ReturnType<DepositEscrowContract["readEscrowState"]>>> {
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const state = await escrow.readEscrowState(filter);
    if (state !== undefined && state.state === expected) return state;
    await new Promise((resolve) => setTimeout(resolve, 4000));
  }
  throw new Error(`timed out waiting for the escrow to show state "${expected}"`);
}

async function waitForInclusion(provider: KoiosProvider | BlockfrostProvider, txHash: string): Promise<void> {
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

/** B2: register a payment against the existing, already-deployed schedule. */
async function runB2(
  provider: KoiosProvider | BlockfrostProvider,
  payment: PaymentContract,
  tenantWallet: MeshWallet,
): Promise<void> {
  const scripts = payment.getScripts({ txHash: CREATE_DEPOSIT_TX, outputIndex: 1 });
  const schedule = await payment.readState(scripts);
  if (schedule === undefined) throw new Error("no schedule found at the payment script address");
  console.log(
    `B2 schedule: tenant ${schedule.tenant}, landlord ${schedule.landlord}, ` +
      `${schedule.amount} lovelace, period ${schedule.period} ms`,
  );
  const paidAt = Date.now();
  const registration = await payment.registerPayment(schedule.utxo, scripts, { paidAt });
  console.log(`B2 registerPayment tx ${registration.txHash}`);
  if (!submit) {
    console.log("  (prepare only — pass --submit to sign and send)");
    return;
  }
  await registration.sign();
  await registration.submit();
  console.log("  submitted; waiting for inclusion");
  await waitForInclusion(provider, registration.txHash);
  console.log("  B2 done.");
}

/** B1 + B3: a new escrow, disputed and resolved by tenant + fresh landlord. */
async function runB3(
  provider: KoiosProvider | BlockfrostProvider,
  escrow: DepositEscrowContract,
  tenantWallet: MeshWallet,
  landlordWallet: MeshWallet,
  tenantAddress: string,
  landlordAddress: string,
): Promise<void> {
  const selfFilter = { tenant: tenantAddress, landlord: landlordAddress };

  let state = await escrow.readEscrowState(selfFilter);
  if (state === undefined) {
    const deadline = BigInt(Date.now() + 365 * 24 * 60 * 60 * 1000);
    const deposit = await escrow.createDeposit({
      amountLovelace: DEPOSIT_LOVELACE,
      landlordAddress,
      deadline,
    });
    console.log(`B1 createDeposit tx ${deposit.txHash} (new escrow, tenant + new landlord)`);
    if (!submit) {
      console.log("  (prepare only — pass --submit to create it and continue to B3)");
      return;
    }
    await deposit.sign();
    await deposit.submit();
    console.log("  submitted; waiting for inclusion");
    await waitForInclusion(provider, deposit.txHash);
    state = await waitForEscrowState(escrow, selfFilter, "active");
  } else {
    console.log(`B1 escrow already exists for this tenant/landlord pair: ${state.utxo.input.txHash}`);
  }

  if (state.state === "active") {
    const dispute = await escrow.startDispute(state.utxo, "tenant");
    console.log(`B3 startDispute tx ${dispute.txHash}`);
    if (!submit) {
      console.log("  (prepare only)");
      return;
    }
    await dispute.sign();
    await dispute.submit();
    console.log("  submitted; waiting for inclusion");
    await waitForInclusion(provider, dispute.txHash);
    console.log("  waiting for the escrow's address-UTxO read to catch up to \"in_dispute\"...");
    state = await waitForEscrowState(escrow, selfFilter, "in_dispute");
  } else {
    console.log(`escrow is already "${state.state}"`);
  }

  if (state.state !== "in_dispute") {
    console.log(`nothing more to do here — escrow is "${state.state}"`);
    return;
  }

  const resolution = await escrow.resolveDispute(state.utxo, {
    toLandlord: true,
    signers: ["landlord", "tenant"],
  });
  console.log(`B3 resolveDispute tx ${resolution.txHash}`);
  if (!submit) {
    console.log("  (prepare only)");
    return;
  }
  await resolution.sign({ signers: [tenantWallet, landlordWallet] });
  await resolution.submit();
  console.log("  submitted; waiting for inclusion");
  await waitForInclusion(provider, resolution.txHash);
  console.log("  B3 done.");
}

async function main(): Promise<void> {
  const provider = makeProvider();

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
  console.log(`tenant:       ${tenantAddress}`);
  console.log(`new landlord: ${landlordAddress}\n`);

  const payment = new PaymentContract({ provider, network: "preprod", wallet: tenantWallet });
  const escrow = new DepositEscrowContract({
    provider,
    network: "preprod",
    wallet: tenantWallet,
    arbiterKeyHash: ARBITER_KEY_HASH,
  });

  // B2 first, on its own — never gated on how B3 below turns out.
  try {
    await runB2(provider, payment, tenantWallet);
  } catch (error) {
    reportFailure("B2", error);
  }

  console.log("");
  try {
    await runB3(provider, escrow, tenantWallet, landlordWallet, tenantAddress, landlordAddress);
  } catch (error) {
    reportFailure("B3", error);
  }
}

/**
 * MeshJS/Koios wrap a submission failure in a short, generic message. Print
 * every own-enumerable field of the error (and its cause chain, if any) so
 * the actual ledger-rule rejection — not just "the ledger refused it" — is
 * visible when something fails on real preprod rather than the local
 * offline evaluator.
 */
function reportFailure(label: string, error: unknown): void {
  console.error(`${label} FAILED:`, (error as Error)?.message ?? error);
  try {
    console.error(
      `${label} full error:`,
      JSON.stringify(error, Object.getOwnPropertyNames(error as object), 2),
    );
  } catch {
    console.error(`${label} full error (raw):`, error);
  }
  const cause = (error as { cause?: unknown })?.cause;
  if (cause !== undefined) {
    console.error(`${label} cause:`, cause);
  }
}

main().catch((error) => {
  reportFailure("run", error);
  process.exit(1);
});
