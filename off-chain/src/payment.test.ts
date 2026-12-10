import { describe, expect, it } from "vitest";

import { core, deserializeDatum, serializeData, stringToHex } from "@meshsdk/core";

import { hasBundledBlueprint } from "./contract.js";
import {
  PaymentContract,
  THREAD_NAME,
  arrearsDatumData,
  decodeDatum,
  encodeDatum,
  nextDatumData,
  type PaymentDatum,
  type PaymentScripts,
  type PaymentTerms,
} from "./payment.js";

// C2.3: unit coverage for the pure datum transforms and the state reader.
// The devnet round-trip (build + sign + submit) lives in
// payment.integration.test.ts and runs only when a devnet is available.

const bundled = hasBundledBlueprint();
const SEED = { txHash: "00".repeat(32), outputIndex: 0 };

const TENANT = core.serializeAddress({ pubKeyHash: "11".repeat(28) }, 0);
const LANDLORD = core.serializeAddress(
  { pubKeyHash: "22".repeat(28), stakeCredentialHash: "33".repeat(28) },
  0,
);

const TERMS: PaymentTerms = {
  tenant: TENANT,
  landlord: LANDLORD,
  asset: { policyId: "", assetName: "" },
  amount: 1_000_000n,
  period: 2_592_000_000,
  nextDue: 1_700_000_000_000,
};

const DATUM: PaymentDatum = {
  ...TERMS,
  payments: [
    {
      index: 0,
      due: TERMS.nextDue,
      paidAt: TERMS.nextDue + 60_000,
      amount: TERMS.amount,
    },
  ],
  arrears: false,
};

function offlineContract(provider?: unknown): PaymentContract {
  return new PaymentContract({
    provider: (provider ?? undefined) as never,
    wallet: undefined as never,
    network: "preview",
  });
}

function roundTrip(datum: PaymentDatum): PaymentDatum {
  const raw = deserializeDatum(serializeData(encodeDatum(datum)));
  return decodeDatum(raw);
}

function utxoWithToken(scripts: PaymentScripts, cbor: string) {
  return {
    input: { txHash: "aa".repeat(32), outputIndex: 0 },
    output: {
      address: scripts.paymentAddress,
      amount: [
        { unit: scripts.threadUnit, quantity: "1" },
        { unit: "lovelace", quantity: "2000000" },
      ],
      plutusData: cbor,
    },
  };
}

describe("Payment datum encoding", () => {
  it("round-trips every field through Plutus data", () => {
    const decoded = roundTrip(DATUM);
    expect(decoded.tenant).toBe(DATUM.tenant);
    expect(decoded.landlord).toBe(DATUM.landlord);
    expect(decoded.asset).toEqual(DATUM.asset);
    expect(decoded.amount).toBe(DATUM.amount);
    expect(decoded.period).toBe(DATUM.period);
    expect(decoded.nextDue).toBe(DATUM.nextDue);
    expect(decoded.payments).toEqual(DATUM.payments);
    expect(decoded.arrears).toBe(false);
  });

  it("encodes a base address with its stake credential", () => {
    const encoded = encodeDatum(DATUM) as { fields: unknown[] };
    expect(encoded.fields[1]).toEqual({
      alternative: 0,
      fields: [
        { alternative: 0, fields: ["22".repeat(28)] },
        {
          // Some(Inline(Credential.VerificationKey(stakeVkh)))
          alternative: 0,
          fields: [
            {
              alternative: 0,
              fields: [{ alternative: 0, fields: ["33".repeat(28)] }],
            },
          ],
        },
      ],
    });
  });

  it("encodes a script stake credential", () => {
    const address = core.serializeAddress(
      { pubKeyHash: "11".repeat(28), stakeScriptCredentialHash: "33".repeat(28) },
      0,
    );
    const encoded = encodeDatum({ ...DATUM, landlord: address }) as {
      fields: unknown[];
    };
    expect(encoded.fields[1]).toEqual({
      alternative: 0,
      fields: [
        { alternative: 0, fields: ["11".repeat(28)] },
        {
          // Some(Inline(Credential.Script(stakeHash)))
          alternative: 0,
          fields: [
            {
              alternative: 0,
              fields: [{ alternative: 1, fields: ["33".repeat(28)] }],
            },
          ],
        },
      ],
    });
  });

  it("encodes an enterprise address with no stake credential", () => {
    const address = core.serializeAddress({ pubKeyHash: "11".repeat(28) }, 0);
    const encoded = encodeDatum({ ...DATUM, landlord: address }) as {
      fields: unknown[];
    };
    expect(encoded.fields[1]).toEqual({
      alternative: 0,
      fields: [
        { alternative: 0, fields: ["11".repeat(28)] },
        { alternative: 1, fields: [] },
      ],
    });
  });

  it("appends a receipt, advances next_due and clears arrears", () => {
    const raw = deserializeDatum(serializeData(encodeDatum(DATUM)));
    const decoded = decodeDatum(raw);
    const paidAt = DATUM.nextDue + 120_000;

    const next = decodeDatum(
      deserializeDatum(serializeData(nextDatumData(raw, decoded, paidAt))),
    );

    expect(next.payments).toHaveLength(DATUM.payments.length + 1);
    expect(next.payments.at(-1)).toEqual({
      index: DATUM.payments.length,
      due: DATUM.nextDue,
      paidAt,
      amount: DATUM.amount,
    });
    expect(next.nextDue).toBe(DATUM.nextDue + DATUM.period);
    expect(next.arrears).toBe(false);
  });

  it("clears a previous arrears flag when a payment lands", () => {
    const overdue: PaymentDatum = { ...DATUM, arrears: true };
    const raw = deserializeDatum(serializeData(encodeDatum(overdue)));
    const next = decodeDatum(
      deserializeDatum(
        serializeData(nextDatumData(raw, decodeDatum(raw), overdue.nextDue)),
      ),
    );
    expect(next.arrears).toBe(false);
  });

  it("flags arrears without touching the schedule dates or history", () => {
    const raw = deserializeDatum(serializeData(encodeDatum(DATUM)));
    const next = decodeDatum(
      deserializeDatum(serializeData(arrearsDatumData(raw))),
    );
    expect(next.arrears).toBe(true);
    expect(next.nextDue).toBe(DATUM.nextDue);
    expect(next.payments).toEqual(DATUM.payments);
  });
});

describe("Payment contract scripts", () => {
  it.runIf(bundled)("derives a policy id, payment address and thread unit", () => {
    const contract = offlineContract();
    const scripts = contract.getScripts(SEED);

    expect(scripts.policyId).toMatch(/^[0-9a-f]{56}$/);
    expect(scripts.paymentAddress.startsWith("addr_test")).toBe(true);
    expect(scripts.threadNameHex).toBe(stringToHex(THREAD_NAME));
    expect(scripts.threadUnit).toBe(scripts.policyId + scripts.threadNameHex);
  });
});

describe("Payment state reader", () => {
  it.runIf(bundled)("returns typed state and derives arrears from time", async () => {
    const scripts = offlineContract().getScripts(SEED);
    const overdue: PaymentTerms = { ...TERMS, nextDue: Date.now() - 1_000 };
    const cbor = serializeData(
      encodeDatum({ ...overdue, payments: [], arrears: false }),
    );
    const contract = offlineContract({
      fetchAddressUTxOs: async () => [utxoWithToken(scripts, cbor)],
    });

    const state = await contract.readState(scripts);

    expect(state).toBeDefined();
    expect(state!.nextDue).toBe(overdue.nextDue);
    expect(state!.payments).toEqual([]);
    expect(state!.inArrears).toBe(true);
  });

  it.runIf(bundled)("returns undefined when the schedule has no state UTxO", async () => {
    const scripts = offlineContract().getScripts(SEED);
    const contract = offlineContract({ fetchAddressUTxOs: async () => [] });

    await expect(contract.readState(scripts)).resolves.toBeUndefined();
  });

  it.runIf(bundled)("ignores UTxOs without the schedule token", async () => {
    const scripts = offlineContract().getScripts(SEED);
    const cbor = serializeData(encodeDatum({ ...DATUM, payments: [], arrears: false }));
    const unrelated = utxoWithToken(scripts, cbor);
    unrelated.output.amount[0] = { unit: "deadbeef", quantity: "1" };
    const contract = offlineContract({
      fetchAddressUTxOs: async () => [unrelated],
    });

    await expect(contract.readState(scripts)).resolves.toBeUndefined();
  });
});

// Staging-integration-audit (test/staging-integration-audit): edge-case sweep
// over the off-chain builders, mirroring the on-chain sweep in
// validators/payment.ak and validators/deposit_escrow.ak.
//
// escrow.ts's assertValidInitialDeposit rejects landlordAddress ===
// tenantAddress before it ever builds a create-deposit transaction.
// PaymentContract's private validateTerms (see payment.ts) checks that the
// tenant is a pubkey address, that amount/period/nextDue are sane, and that
// the asset shape is valid — but it never compares `terms.tenant` to
// `terms.landlord`. This test does not (and cannot, without a devnet) submit
// a transaction; it shows that validateTerms specifically lets
// tenant === landlord through by asserting createSchedule fails for an
// unrelated reason (no real wallet/UTxOs here) rather than the
// landlord/tenant-identical case being caught up front like the escrow side.
describe("Payment contract term validation (edge-case sweep)", () => {
  it.runIf(bundled)(
    "does not reject a schedule whose tenant and landlord are the same address",
    async () => {
      const contract = offlineContract();
      const sameParty = { ...TERMS, landlord: TERMS.tenant };

      let rejection: unknown;
      try {
        await contract.createSchedule(sameParty);
      } catch (err) {
        rejection = err;
      }

      // It DOES eventually fail here — there's no real wallet/UTxOs behind
      // this offline contract — but not because validateTerms caught
      // tenant === landlord. The gap is that nothing ever does.
      expect(rejection).toBeDefined();
      expect(String(rejection)).not.toMatch(/tenant must be a public-key address/i);
      expect(String(rejection)).not.toMatch(/landlord/i);
    },
  );
});
