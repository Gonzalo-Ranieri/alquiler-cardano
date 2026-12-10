import { core, deserializeDatum, serializeData } from "@meshsdk/core";
import type { Data } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { buildInitialDatum, decodeEscrowDatum, DepositEscrowContract } from "./escrow.js";

// C3.3/B3: unit coverage for the escrow datum codec and the state reader.
//
// The datum's wire format is pinned here on purpose: `Constr 0 [deposit_amount,
// landlord, tenant, deadline, state]`, with the state as `Constr 0..3 []` for
// Active / Released / Refunded / InDispute. A change to it would break every
// escrow already on chain, so the test states it rather than deriving it from
// the implementation.

const LANDLORD = core.serializeAddress(
  { pubKeyHash: "a".repeat(56), stakeCredentialHash: "b".repeat(56) },
  0,
);
const TENANT = core.serializeAddress(
  { pubKeyHash: "c".repeat(56), stakeCredentialHash: "d".repeat(56) },
  0,
);
const AMOUNT = 50_000_000n;
const DEADLINE = 1_893_456_000_000n;

/** The escrow datum with the given lifecycle state. */
function datumData(state: number): Data {
  const base = buildInitialDatum(
    { amountLovelace: AMOUNT, landlordAddress: LANDLORD, deadline: DEADLINE },
    TENANT,
  );
  const fields = (base as { fields: Data[] }).fields;
  return {
    alternative: 0,
    fields: [...fields.slice(0, 4), { alternative: state, fields: [] }],
  };
}

/** Round-trip through the chain's encoding, the way a real datum arrives. */
function decode(state: number) {
  const raw = deserializeDatum(serializeData(datumData(state)));
  return decodeEscrowDatum(raw, 0);
}

describe("escrow datum codec", () => {
  it("decodes the amount, the parties and the deadline", () => {
    const datum = decode(0);
    expect(datum.depositAmount).toBe(AMOUNT);
    expect(datum.deadline).toBe(DEADLINE);
    expect(datum.landlord).toBe(LANDLORD);
    expect(datum.tenant).toBe(TENANT);
  });

  it("maps every lifecycle state", () => {
    expect(decode(0).state).toBe("active");
    expect(decode(1).state).toBe("released");
    expect(decode(2).state).toBe("refunded");
    expect(decode(3).state).toBe("in_dispute");
  });

  it("rejects a datum that is not an escrow datum", () => {
    expect(() => decodeEscrowDatum({ constructor: 0n, fields: [] }, 0)).toThrow(
      "EscrowDatum must have 5 fields, got 0",
    );
  });
});

describe("escrow state reader", () => {
  it("returns undefined when there is no escrow on chain", async () => {
    const provider = { fetchAddressUTxOs: async () => [] };
    const contract = new DepositEscrowContract({
      provider: provider as never,
      network: "preview",
      wallet: {} as never,
      arbiterKeyHash: "9".repeat(56),
    });
    expect(await contract.readEscrowState()).toBeUndefined();
  });
});
