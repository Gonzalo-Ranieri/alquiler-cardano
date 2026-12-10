import { describe, expect, it } from "vitest";

import { core, deserializeDatum, mConStr0, serializeData, UTxO } from "@meshsdk/core";

import {
  buildInitialDatum,
  type CreateDepositParams,
  decodeEscrowDatum,
  DepositEscrowContract,
  pickRefundBranch,
} from "./escrow.js";

// C1.2: unit coverage for the pure datum decoding and refund-branch selection
// the release/refund builders rely on, plus their client-side `state ==
// Active` fail-fast (mirrors `assertValidInitialDeposit`'s role for C1.1).
// The devnet round-trip (build + co-sign + submit, for both a successful
// release and both RefundToTenant branches) lives in
// escrow.integration.test.ts and runs only when a devnet is available.

const TENANT = core.serializeAddress({ pubKeyHash: "11".repeat(28) }, 0);
const LANDLORD = core.serializeAddress(
  { pubKeyHash: "22".repeat(28), stakeCredentialHash: "33".repeat(28) },
  0,
);

const PARAMS: CreateDepositParams = {
  amountLovelace: 50_000_000n,
  landlordAddress: LANDLORD,
  deadline: 1_893_456_000_000n,
};

/** An escrow UTxO carrying the given inline datum, shaped like a real fetch result. */
function escrowUtxo(datum: ReturnType<typeof buildInitialDatum>): UTxO {
  return {
    input: { txHash: "aa".repeat(32), outputIndex: 0 },
    output: {
      address: "addr_test1_script_placeholder",
      amount: [{ unit: "lovelace", quantity: PARAMS.amountLovelace.toString() }],
      plutusData: serializeData(datum),
    },
  };
}

/** Same datum as `buildInitialDeposit` would produce, but with `state` overridden — for exercising non-Active rejections. */
function datumWithState(stateConstr: ReturnType<typeof mConStr0>) {
  const base = buildInitialDatum(PARAMS, TENANT) as { fields: unknown[] };
  return { ...base, fields: [...base.fields.slice(0, 4), stateConstr] };
}

function offlineContract(): DepositEscrowContract {
  return new DepositEscrowContract({
    provider: undefined as never,
    wallet: undefined as never,
    network: "preview",
  });
}

describe("Escrow datum decoding", () => {
  it("round-trips a freshly created deposit's datum", () => {
    const datum = buildInitialDatum(PARAMS, TENANT);
    const raw = deserializeDatum(serializeData(datum));
    const decoded = decodeEscrowDatum(
      { input: { txHash: "00".repeat(32), outputIndex: 0 }, output: { address: "x", amount: [], plutusData: serializeData(datum) } },
      0,
    );
    expect(raw).toBeDefined(); // sanity: the datum is well-formed Plutus data
    expect(decoded.depositAmount).toBe(PARAMS.amountLovelace);
    expect(decoded.landlordAddress).toBe(LANDLORD);
    expect(decoded.tenantAddress).toBe(TENANT);
    expect(decoded.deadline).toBe(PARAMS.deadline);
    expect(decoded.state).toBe("Active");
  });

  it("decodes a landlord address with no stake credential (enterprise address)", () => {
    const enterpriseLandlord = core.serializeAddress({ pubKeyHash: "44".repeat(28) }, 0);
    const datum = buildInitialDatum({ ...PARAMS, landlordAddress: enterpriseLandlord }, TENANT);
    const decoded = decodeEscrowDatum(
      { input: { txHash: "00".repeat(32), outputIndex: 0 }, output: { address: "x", amount: [], plutusData: serializeData(datum) } },
      0,
    );
    expect(decoded.landlordAddress).toBe(enterpriseLandlord);
  });

  it("decodes every EscrowState variant, in on-chain constructor order", () => {
    const utxoFor = (stateConstr: ReturnType<typeof mConStr0>) =>
      decodeEscrowDatum(
        {
          input: { txHash: "00".repeat(32), outputIndex: 0 },
          output: { address: "x", amount: [], plutusData: serializeData(datumWithState(stateConstr)) },
        },
        0,
      );
    expect(utxoFor(mConStr0([])).state).toBe("Active");
    expect(utxoFor({ alternative: 1, fields: [] }).state).toBe("Released");
    expect(utxoFor({ alternative: 2, fields: [] }).state).toBe("Refunded");
    expect(utxoFor({ alternative: 3, fields: [] }).state).toBe("InDispute");
  });

  it("rejects a datum with the wrong field count", () => {
    const malformed = { alternative: 0, fields: [1n, 2n] };
    expect(() =>
      decodeEscrowDatum(
        {
          input: { txHash: "00".repeat(32), outputIndex: 0 },
          output: { address: "x", amount: [], plutusData: serializeData(malformed) },
        },
        0,
      ),
    ).toThrow(/5 fields/);
  });
});

describe("pickRefundBranch", () => {
  const deadline = 1_000_000n;

  it("picks the early, both-consent branch strictly before the deadline", () => {
    expect(pickRefundBranch({ deadline }, 999_999)).toBe("earlyWithConsent");
  });

  it("picks the early, both-consent branch exactly at the deadline (not yet strictly after)", () => {
    expect(pickRefundBranch({ deadline }, 1_000_000)).toBe("earlyWithConsent");
  });

  it("picks the tenant-alone, after-deadline branch once the deadline has passed", () => {
    expect(pickRefundBranch({ deadline }, 1_000_001)).toBe("afterDeadline");
  });

  it("accepts a bigint `at` as well as a number", () => {
    expect(pickRefundBranch({ deadline }, 1_000_001n)).toBe("afterDeadline");
  });
});

describe("release/refund fail fast on a non-Active escrow", () => {
  // These never reach the network: `assertActiveEscrow` runs before any
  // provider/wallet call, so a fake offline contract is enough here. The
  // Active-state round trip (where the builder actually runs) is exercised
  // against the real devnet in escrow.integration.test.ts.
  const contract = offlineContract();

  it("release() rejects an already-Released escrow", async () => {
    const utxo = escrowUtxo(datumWithState({ alternative: 1, fields: [] }) as never);
    await expect(contract.release(utxo)).rejects.toThrow(/"Released"/);
  });

  it("refund() rejects an already-Refunded escrow", async () => {
    const utxo = escrowUtxo(datumWithState({ alternative: 2, fields: [] }) as never);
    await expect(contract.refund(utxo)).rejects.toThrow(/"Refunded"/);
  });

  it("release() rejects an escrow InDispute", async () => {
    const utxo = escrowUtxo(datumWithState({ alternative: 3, fields: [] }) as never);
    await expect(contract.release(utxo)).rejects.toThrow(/"InDispute"/);
  });
});
