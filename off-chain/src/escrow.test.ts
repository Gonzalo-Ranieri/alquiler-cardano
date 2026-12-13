import { describe, expect, it } from "vitest";

import { core, deserializeDatum, mConStr0, serializeData, UTxO } from "@meshsdk/core";

import {
  assertValidInitialDeposit,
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
//
// C1.3: `createDeposit`'s full structural build (correct script address,
// locked value and attached datum) is already exercised end-to-end against a
// real devnet in escrow.integration.test.ts ("locks the deposit at the
// deposit_escrow script address with a valid EscrowDatum") — that test is
// part of this same Vitest suite, just gated to run only when a devnet is
// available (`INDEXER_URL`), same as every other integration test in this
// package. The gap this file closes is `assertValidInitialDeposit`'s
// rejection cases: unlike `release`/`refund`'s `assertActiveEscrow`, none of
// them had a direct unit test. They mirror `is_valid_initial_deposit`'s
// rejection cases in `on-chain/validators/deposit_escrow.ak`.

/** The arbiter is a deployment constant of the validator; any 28 bytes of hex will do here. */
const ARBITER_KEY_HASH = "99999999999999999999999999999999999999999999999999999999";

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

/**
 * An escrow UTxO carrying the given inline datum, shaped like a real fetch
 * result. It sits at the contract's own script address: both `release`/`refund`
 * and the dispute builders refuse a UTxO that is not the escrow's.
 */
function escrowUtxo(datum: ReturnType<typeof buildInitialDatum>): UTxO {
  return {
    input: { txHash: "aa".repeat(32), outputIndex: 0 },
    output: {
      address: offlineContract().scriptAddress,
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
    arbiterKeyHash: ARBITER_KEY_HASH,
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
    expect(decoded.landlord).toBe(LANDLORD);
    expect(decoded.tenant).toBe(TENANT);
    expect(decoded.deadline).toBe(PARAMS.deadline);
    expect(decoded.state).toBe("active");
  });

  it("decodes a landlord address with no stake credential (enterprise address)", () => {
    const enterpriseLandlord = core.serializeAddress({ pubKeyHash: "44".repeat(28) }, 0);
    const datum = buildInitialDatum({ ...PARAMS, landlordAddress: enterpriseLandlord }, TENANT);
    const decoded = decodeEscrowDatum(
      { input: { txHash: "00".repeat(32), outputIndex: 0 }, output: { address: "x", amount: [], plutusData: serializeData(datum) } },
      0,
    );
    expect(decoded.landlord).toBe(enterpriseLandlord);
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
    expect(utxoFor(mConStr0([])).state).toBe("active");
    expect(utxoFor({ alternative: 1, fields: [] }).state).toBe("released");
    expect(utxoFor({ alternative: 2, fields: [] }).state).toBe("refunded");
    expect(utxoFor({ alternative: 3, fields: [] }).state).toBe("in_dispute");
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

describe("assertValidInitialDeposit", () => {
  // Client-side mirror of `is_valid_initial_deposit` in
  // `on-chain/validators/deposit_escrow.ak`. `state == Active` isn't checked
  // here (it's enforced by construction — see escrow.ts) and
  // `deposit_amount == locked_lovelace` isn't a separate rejection case
  // either: `createDeposit` always locks exactly `params.amountLovelace`, so
  // the two can never disagree.

  it("accepts valid params (sanity check before exercising the rejections)", () => {
    expect(() => assertValidInitialDeposit(PARAMS, TENANT)).not.toThrow();
  });

  it("rejects a zero deposit amount", () => {
    expect(() =>
      assertValidInitialDeposit({ ...PARAMS, amountLovelace: 0n }, TENANT),
    ).toThrow(/amountLovelace must be > 0/);
  });

  it("rejects a negative deposit amount", () => {
    expect(() =>
      assertValidInitialDeposit({ ...PARAMS, amountLovelace: -1n }, TENANT),
    ).toThrow(/amountLovelace must be > 0/);
  });

  it("rejects a zero deadline", () => {
    expect(() => assertValidInitialDeposit({ ...PARAMS, deadline: 0n }, TENANT)).toThrow(
      /deadline must be > 0/,
    );
  });

  it("rejects a negative deadline", () => {
    expect(() => assertValidInitialDeposit({ ...PARAMS, deadline: -1n }, TENANT)).toThrow(
      /deadline must be > 0/,
    );
  });

  it("rejects a landlord address identical to the tenant's own", () => {
    expect(() =>
      assertValidInitialDeposit({ ...PARAMS, landlordAddress: TENANT }, TENANT),
    ).toThrow(/landlordAddress must differ from the tenant's own address/);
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
    await expect(contract.release(utxo)).rejects.toThrow(/"released"/);
  });

  it("refund() rejects an already-Refunded escrow", async () => {
    const utxo = escrowUtxo(datumWithState({ alternative: 2, fields: [] }) as never);
    await expect(contract.refund(utxo)).rejects.toThrow(/"refunded"/);
  });

  it("release() rejects an escrow InDispute", async () => {
    const utxo = escrowUtxo(datumWithState({ alternative: 3, fields: [] }) as never);
    await expect(contract.release(utxo)).rejects.toThrow(/"in_dispute"/);
  });
});

describe("escrow state reader", () => {
  it("returns undefined when there is no escrow on chain", async () => {
    const contract = new DepositEscrowContract({
      provider: { fetchAddressUTxOs: async () => [] } as never,
      wallet: undefined as never,
      network: "preview",
      arbiterKeyHash: ARBITER_KEY_HASH,
    });
    expect(await contract.readEscrowState()).toBeUndefined();
  });

  // Two leases sharing one script address (spec/escrow.md, "Known
  // limitation") — the scenario the {tenant, landlord} filter exists for.
  const TENANT2 = core.serializeAddress({ pubKeyHash: "55".repeat(28) }, 0);
  const LANDLORD2 = core.serializeAddress({ pubKeyHash: "66".repeat(28) }, 0);

  function utxoFor(txHash: string, tenant: string, landlordAddress: string): UTxO {
    return {
      input: { txHash, outputIndex: 0 },
      output: {
        address: offlineContract().scriptAddress,
        amount: [{ unit: "lovelace", quantity: PARAMS.amountLovelace.toString() }],
        plutusData: serializeData(buildInitialDatum({ ...PARAMS, landlordAddress }, tenant)),
      },
    };
  }

  function contractOver(utxos: UTxO[]): DepositEscrowContract {
    return new DepositEscrowContract({
      provider: { fetchAddressUTxOs: async () => utxos } as never,
      wallet: undefined as never,
      network: "preview",
      arbiterKeyHash: ARBITER_KEY_HASH,
    });
  }

  it("with no filter, returns the first datum-carrying UTxO (pre-existing, single-lease behaviour)", async () => {
    const first = utxoFor("aa".repeat(32), TENANT, LANDLORD);
    const second = utxoFor("bb".repeat(32), TENANT2, LANDLORD2);
    const state = await contractOver([first, second]).readEscrowState();
    expect(state?.utxo.input.txHash).toBe(first.input.txHash);
  });

  it("with a filter, picks the matching escrow out of several at the same address", async () => {
    const mine = utxoFor("aa".repeat(32), TENANT, LANDLORD);
    const someoneElses = utxoFor("bb".repeat(32), TENANT2, LANDLORD2);
    const state = await contractOver([someoneElses, mine]).readEscrowState({
      tenant: TENANT,
      landlord: LANDLORD,
    });
    expect(state?.utxo.input.txHash).toBe(mine.input.txHash);
  });

  it("with a filter, returns undefined when no escrow matches", async () => {
    const someoneElses = utxoFor("bb".repeat(32), TENANT2, LANDLORD2);
    const state = await contractOver([someoneElses]).readEscrowState({
      tenant: TENANT,
      landlord: LANDLORD,
    });
    expect(state).toBeUndefined();
  });

  it("throws rather than guess when two escrows match the same filter", async () => {
    const first = utxoFor("aa".repeat(32), TENANT, LANDLORD);
    const duplicate = utxoFor("cc".repeat(32), TENANT, LANDLORD);
    await expect(
      contractOver([first, duplicate]).readEscrowState({ tenant: TENANT, landlord: LANDLORD }),
    ).rejects.toThrow(/2 escrows/);
  });
});

describe("startDispute", () => {
  const contract = offlineContract();
  const onScript = () =>
    ({
      input: { txHash: "aa".repeat(32), outputIndex: 0 },
      output: {
        address: contract.scriptAddress,
        amount: [{ unit: "lovelace", quantity: "50000000" }],
        plutusData: serializeData(buildInitialDatum(PARAMS, TENANT)),
      },
    }) as never;

  it("refuses a UTxO that is not at the escrow's address", async () => {
    const utxo = onScript();
    utxo.output.address = TENANT;
    await expect(contract.startDispute(utxo, "tenant")).rejects.toThrow(
      "the UTxO is not at the deposit_escrow script address",
    );
  });

  it("refuses a UTxO with no inline datum", async () => {
    const utxo = onScript();
    delete utxo.output.plutusData;
    await expect(contract.startDispute(utxo, "tenant")).rejects.toThrow(
      "the escrow UTxO does not carry an inline datum",
    );
  });

  it("refuses an escrow that is not active", async () => {
    const utxo = onScript();
    utxo.output.plutusData = serializeData(
      datumWithState({ alternative: 3, fields: [] }) as never,
    );
    await expect(contract.startDispute(utxo, "tenant")).rejects.toThrow(
      "the escrow is not active (state: in_dispute)",
    );
  });
});

describe("resolveDispute", () => {
  const contract = offlineContract();
  const inDispute = () =>
    ({
      input: { txHash: "aa".repeat(32), outputIndex: 0 },
      output: {
        address: contract.scriptAddress,
        amount: [{ unit: "lovelace", quantity: "50000000" }],
        plutusData: serializeData(datumWithState({ alternative: 3, fields: [] })),
      },
    }) as never;

  it("refuses a resolution with a single signature", async () => {
    await expect(
      contract.resolveDispute(inDispute(), { toLandlord: true, signers: ["landlord"] }),
    ).rejects.toThrow(
      "a dispute resolution needs 2 of the 3 parties (landlord, tenant, arbiter); got 1",
    );
  });

  it("refuses two signatures from the same party", async () => {
    await expect(
      contract.resolveDispute(inDispute(), {
        toLandlord: true,
        signers: ["landlord", "landlord"],
      }),
    ).rejects.toThrow(
      "a dispute resolution needs 2 of the 3 parties (landlord, tenant, arbiter); got 1",
    );
  });

  it("refuses a recipient that is not one of the two who sign", async () => {
    await expect(
      contract.resolveDispute(inDispute(), { toLandlord: true, signers: ["tenant", "arbiter"] }),
    ).rejects.toThrow("the party that receives the deposit must be one of the two who sign it");
  });

  it("refuses an escrow that is not in dispute", async () => {
    const utxo = inDispute();
    utxo.output.plutusData = serializeData(buildInitialDatum(PARAMS, TENANT));
    await expect(
      contract.resolveDispute(utxo, { toLandlord: true, signers: ["landlord", "arbiter"] }),
    ).rejects.toThrow("the escrow is not in dispute (state: active)");
  });
});
