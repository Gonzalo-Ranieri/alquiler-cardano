import { core, deserializeDatum, serializeData } from "@meshsdk/core";
import type { Data } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { buildInitialDatum, decodeEscrowDatum, DepositEscrowContract } from "./escrow.js";

// C3.3/B3: unit coverage for the escrow datum codec, the state reader and the
// dispute builders' guards.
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
const ARBITER_KEY_HASH = "9".repeat(56);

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

/** A contract with no chain access: the guards run before anything is read. */
function offlineContract(provider?: unknown): DepositEscrowContract {
  return new DepositEscrowContract({
    provider: (provider ?? undefined) as never,
    network: "preview",
    wallet: undefined as never,
    arbiterKeyHash: ARBITER_KEY_HASH,
  });
}

const contract = offlineContract();

/** The escrow UTxO, at the escrow's own address, with the given state. */
function escrowUtxo(state: number, address?: string) {
  return {
    input: { txHash: "aa".repeat(32), outputIndex: 0 },
    output: {
      address: address ?? contract.scriptAddress,
      amount: [{ unit: "lovelace", quantity: "50000000" }],
      plutusData: serializeData(datumData(state)),
    },
  };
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
    const reader = offlineContract({ fetchAddressUTxOs: async () => [] });
    expect(await reader.readEscrowState()).toBeUndefined();
  });
});

describe("startDispute", () => {
  it("refuses a UTxO that is not at the escrow's address", async () => {
    await expect(
      contract.startDispute(escrowUtxo(0, TENANT) as never, "tenant"),
    ).rejects.toThrow("the UTxO is not at the deposit_escrow script address");
  });

  it("refuses a UTxO with no inline datum", async () => {
    const utxo = escrowUtxo(0);
    delete (utxo.output as { plutusData?: string }).plutusData;
    await expect(contract.startDispute(utxo as never, "tenant")).rejects.toThrow(
      "the escrow UTxO does not carry an inline datum",
    );
  });

  it("refuses an escrow that is not active", async () => {
    await expect(contract.startDispute(escrowUtxo(3) as never, "tenant")).rejects.toThrow(
      "the escrow is not active (state: in_dispute)",
    );
    await expect(contract.startDispute(escrowUtxo(1) as never, "landlord")).rejects.toThrow(
      "the escrow is not active (state: released)",
    );
  });
});

describe("resolveDispute", () => {
  it("refuses a resolution with a single signature", async () => {
    await expect(
      contract.resolveDispute(escrowUtxo(3) as never, {
        toLandlord: true,
        signers: ["landlord"],
      }),
    ).rejects.toThrow(
      "a dispute resolution needs 2 of the 3 parties (landlord, tenant, arbiter); got 1",
    );
  });

  it("refuses two signatures from the same party", async () => {
    await expect(
      contract.resolveDispute(escrowUtxo(3) as never, {
        toLandlord: true,
        signers: ["landlord", "landlord"],
      }),
    ).rejects.toThrow(
      "a dispute resolution needs 2 of the 3 parties (landlord, tenant, arbiter); got 1",
    );
  });

  it("refuses a recipient that is not one of the two who sign", async () => {
    await expect(
      contract.resolveDispute(escrowUtxo(3) as never, {
        toLandlord: true,
        signers: ["tenant", "arbiter"],
      }),
    ).rejects.toThrow("the party that receives the deposit must be one of the two who sign it");
  });

  it("refuses an escrow that is not in dispute", async () => {
    await expect(
      contract.resolveDispute(escrowUtxo(0) as never, {
        toLandlord: true,
        signers: ["landlord", "arbiter"],
      }),
    ).rejects.toThrow("the escrow is not in dispute (state: active)");
  });
});
