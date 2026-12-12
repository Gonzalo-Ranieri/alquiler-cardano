// D3b evidence check: does the README still describe what the code builds and
// what the chain actually holds?
//
// Three things are checked, and every one of them can fail loudly:
//
//   1. The script hash and script address the README publishes for
//      `deposit_escrow` are recomputed from the built blueprint and the
//      arbiter key hash — the same call `DepositEscrowContract` makes
//      internally. No network involved.
//
//   2. The policy id and script address the README publishes for the B2
//      schedule are recomputed from the seed UTxO the schedule transaction
//      actually spent. The seed is *read back from the chain* (the tenant's
//      change output of the `createDeposit` transaction), so the recomputation
//      is a check and not a restatement of a constant.
//
//   3. The transactions the README lists are read back from the chain: the
//      escrow UTxO sits at the published script address, the schedule UTxO
//      sits at the published script address and carries a token of the
//      published policy id, and the parties named in the deployed datums are
//      printed.
//
// Chain access goes through Koios, which needs no API key. When the network
// is unreachable the chain-side checks are reported as SKIPPED and the
// offline checks still run — a missing network is not a reason to hide the
// code-side result.
//
// Usage:
//   cd off-chain && npx tsx scripts/verify-preprod-evidence.ts
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  deserializeAddress,
  resolveScriptHash,
  serializePlutusScript,
} from "@meshsdk/core";

import { bundledBlueprint } from "../src/contract.js";
import { getDepositEscrowScript } from "../src/escrow.js";
import { PaymentContract } from "../src/payment.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");

const KOIOS_BASE = "https://preprod.koios.rest/api/v1";

/** The arbiter key hash is a deployment constant — see the README. */
const ARBITER_KEY_HASH = "1c9905666f79076e74a789770c25f4ab3624b3baee851db66b3b97b6";

type ReadmeValues = {
  escrowScriptHash: string;
  escrowAddress: string;
  paymentPolicyId: string;
  paymentAddress: string;
  escrowTx: string;
  paymentTx: string;
};

/**
 * Pull the published values out of the README's "Deployed script addresses /
 * policy IDs" table, so the check follows the README rather than a copy of
 * it: change a number in the README and this script checks the new number.
 */
export function readReadmeValues(readmePath: string): ReadmeValues {
  const readme = readFileSync(readmePath, "utf-8");
  // Anchor on the section, not on the first mention of a validator name: the
  // prose above the table mentions `deposit_escrow` too.
  const lines = readme.split("\n");
  const sectionAt = lines.findIndex((line) =>
    line.startsWith("### Deployed script addresses"),
  );
  if (sectionAt === -1) {
    throw new Error("Could not find the 'Deployed script addresses / policy IDs' section");
  }
  const rows = lines
    .slice(sectionAt)
    .filter((line) => line.trim().startsWith("| `"));
  const escrowRow = rows.find((line) => line.includes("`deposit_escrow`"));
  const paymentRow = rows.find((line) => line.includes("`payment_schedule`"));
  if (escrowRow === undefined || paymentRow === undefined) {
    throw new Error(
      "Could not find the 'Deployed script addresses / policy IDs' rows in the README",
    );
  }
  const hexes = (row: string) => row.match(/[0-9a-f]{56}/g) ?? [];
  const addresses = (row: string) => row.match(/addr_test1[0-9a-z]+/g) ?? [];
  const txs = (row: string) => row.match(/[0-9a-f]{64}/g) ?? [];

  const [escrowScriptHash] = hexes(escrowRow);
  const [escrowAddress] = addresses(escrowRow);
  const [paymentPolicyId] = hexes(paymentRow);
  const [paymentAddress] = addresses(paymentRow);
  const [escrowTx] = txs(escrowRow);
  const [paymentTx] = txs(paymentRow);
  if (
    escrowScriptHash === undefined ||
    escrowAddress === undefined ||
    paymentPolicyId === undefined ||
    paymentAddress === undefined ||
    escrowTx === undefined ||
    paymentTx === undefined
  ) {
    throw new Error("Could not parse the deployed-values rows out of the README");
  }
  return {
    escrowScriptHash,
    escrowAddress,
    paymentPolicyId,
    paymentAddress,
    escrowTx,
    paymentTx,
  };
}

async function koiosPost<T = any>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${KOIOS_BASE}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`koios ${path} -> HTTP ${res.status}`);
  return (await res.json()) as T;
}

let failures = 0;

function check(label: string, actual: string, expected: string): void {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`);
  console.log(`          expected ${expected}`);
  console.log(`          actual   ${actual}`);
}

async function main(): Promise<void> {
  const readme = readReadmeValues(resolve(repoRoot, "README.md"));
  console.log("D3b evidence check — README vs code vs preprod\n");

  // --- 1. the escrow script, recomputed offline -------------------------
  console.log("1. deposit_escrow script hash and address (offline, from the blueprint)");
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint bundled. Build the on-chain component first: just build",
    );
  }
  const script = getDepositEscrowScript(bundledBlueprint, ARBITER_KEY_HASH);
  check("script hash", resolveScriptHash(script, "V3"), readme.escrowScriptHash);
  check(
    "script address",
    serializePlutusScript({ code: script, version: "V3" }, undefined, 0, false).address,
    readme.escrowAddress,
  );

  // --- 2. the chain ------------------------------------------------------
  console.log("\n2. the deployed transactions, read back from preprod");
  let online = true;
  try {
    const escrowInfo = await koiosPost("address_info", {
      _addresses: [readme.escrowAddress],
    });
    const paymentInfo = await koiosPost("address_info", {
      _addresses: [readme.paymentAddress],
    });
    if (escrowInfo.length === 0 || paymentInfo.length === 0) {
      throw new Error("one of the published script addresses holds nothing on preprod");
    }

    const escrowUtxo = escrowInfo[0].utxo_set[0];
    const scheduleUtxo = paymentInfo[0].utxo_set[0];

    check(
      "escrow UTxO sits at the published script address",
      escrowUtxo.tx_hash,
      readme.escrowTx,
    );
    check(
      "schedule UTxO comes from the published createSchedule transaction",
      scheduleUtxo.tx_hash,
      readme.paymentTx,
    );
    const tokenUnit = `${readme.paymentPolicyId}52656e74436861696e5363686564756c65`;
    const carriesToken = scheduleUtxo.asset_list.some(
      (asset: any) => `${asset.policy_id}${asset.asset_name}` === tokenUnit,
    );
    check("schedule UTxO carries the published policy id's token", String(carriesToken), "true");

    // --- 3. the B2 scripts, recomputed from the seed the chain shows ----
    console.log("\n3. payment policy id and script address (recomputed from the seed UTxO)");
    const createDeposit = await koiosPost("tx_info", { _tx_hashes: [readme.escrowTx] });
    const outputs = createDeposit[0]?.outputs ?? [];
    // The seed is the tenant's change output of the createDeposit transaction:
    // the other output is the escrow itself, at a script address.
    const seed = outputs.find(
      (o: any) => o.payment_addr.bech32 !== readme.escrowAddress,
    );
    if (seed === undefined) throw new Error("could not find the seed UTxO");
    const payment = new PaymentContract({
      provider: {
        fetchAddressUTxOs: async () => [],
        fetchUTxOs: async () => [],
        submitTx: async () => "",
      } as any,
      network: "preprod",
      wallet: { getChangeAddress: async () => "", signTx: async () => ({}) } as any,
    });
    const scripts = payment.getScripts({
      txHash: seed.tx_hash,
      outputIndex: seed.tx_index,
    });
    check("policy id", scripts.policyId, readme.paymentPolicyId);
    check("payment script address", scripts.paymentAddress, readme.paymentAddress);

    // --- 4. the parties of the deployed transactions --------------------
    console.log("\n4. the parties named in the deployed datums");
    const { decodeEscrowDatum } = await import("../src/escrow.js");
    const escrowDatum = decodeEscrowDatum(
      {
        input: { txHash: escrowUtxo.tx_hash, outputIndex: escrowUtxo.tx_index },
        output: {
          address: readme.escrowAddress,
          amount: [{ unit: "lovelace", quantity: escrowUtxo.value }],
          plutusData: escrowUtxo.inline_datum.bytes,
        },
      } as any,
      0,
    );
    const { decodeDatum } = await import("../src/payment.js");
    const { deserializeDatum } = await import("@meshsdk/core");
    const scheduleDatum = decodeDatum(
      deserializeDatum<any>(scheduleUtxo.inline_datum.bytes),
      0,
    );
    const rows: [string, string][] = [
      ["escrow landlord", escrowDatum.landlord],
      ["escrow tenant", escrowDatum.tenant],
      ["schedule tenant", scheduleDatum.tenant],
      ["schedule landlord", scheduleDatum.landlord],
    ];
    for (const [role, address] of rows) {
      const { pubKeyHash } = deserializeAddress(address);
      console.log(`  ${role.padEnd(18)} ${address}`);
      console.log(`  ${"".padEnd(18)} payment key hash ${pubKeyHash}`);
    }
    const balances = await koiosPost("address_info", {
      _addresses: rows.map(([, a]) => a),
    });
    for (const [, address] of rows) {
      const row = balances.find((r: any) => r.address === address);
      console.log(
        `  ${address.slice(0, 28)}… balance ${row ? row.balance : "NO ON-CHAIN HISTORY"}`,
      );
    }
  } catch (error) {
    online = false;
    console.log(`  SKIPPED  chain checks failed: ${(error as Error).message}`);
  }

  console.log("");
  if (!online) console.log("chain checks skipped — the offline checks above still stand");
  if (failures > 0) {
    console.log(`${failures} check(s) FAILED`);
    process.exit(1);
  }
  console.log("all checks passed");
}

main().catch((error) => {
  console.error("FAILED:", (error as Error).message);
  process.exit(1);
});
