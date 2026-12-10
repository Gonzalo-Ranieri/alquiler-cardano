import {
  applyParamsToScript,
  BuiltTx,
  builtinByteString,
  Data,
  deserializeAddress,
  deserializeDatum,
  guard,
  IFetcher,
  ISubmitter,
  mBool,
  mConStr,
  mConStr0,
  mConStr3,
  mPubKeyAddress,
  NetworkInput,
  output,
  spend,
  TxBuilder,
  TxWallet,
  UTxO,
} from "@meshsdk/core";

import { Blueprint, bundledBlueprint, findValidator, LANGUAGE_VERSION } from "./contract.js";
import {
  decodeAddress,
  fieldsOf,
  intOf,
  isConstr,
  toBuilderData,
  type MeshData,
} from "./plutus-data.js";

// Off-chain builder for the deposit-escrow "create deposit" transaction (ticket
// C1.1, Phase 2 — off-chain builders). Framework-agnostic (no Node-only
// dependencies), like contract.ts, so it is safe to import from a frontend too.
//
// The `deposit_escrow` spending validator (ticket B1.2) deliberately does NOT
// gate deposit creation as a spend check — see that module's doc comment, "Why
// `Deposit` is not a spend check" — because nothing at the script is spent yet
// when a tenant first locks a deposit. Instead it exposes a structural check,
// `is_valid_initial_deposit(datum, locked_lovelace)`, mirrored here in
// `assertValidInitialDeposit` so a bad call fails fast, client-side, before a
// transaction is ever built: `state == Active`, `deposit_amount > 0`,
// `deposit_amount == locked_lovelace`, `deadline > 0`, `landlord != tenant`.
// See `spec/escrow.md`.

/** Find the `deposit_escrow` spending validator's compiled code in a blueprint. */
export function getDepositEscrowValidator(blueprint: Blueprint): string {
  return findValidator(blueprint, "deposit_escrow.spend");
}

/**
 * Apply the arbiter's key hash to the `deposit_escrow` spending validator.
 *
 * The arbiter is a *deployment constant* of the validator — the third party of
 * the two-of-three dispute quorum — not a field of the datum. Keeping it out
 * of the datum is what stops whoever creates the escrow from choosing the
 * third party of their own dispute.
 */
export function getDepositEscrowScript(blueprint: Blueprint, arbiterKeyHash: string): string {
  return applyParamsToScript(
    getDepositEscrowValidator(blueprint),
    [builtinByteString(arbiterKeyHash)],
    "JSON",
  );
}

/**
 * The `deposit_escrow` validator's compiled code, with the arbiter applied,
 * from the blueprint bundled at build time. Throws if none was bundled — build
 * the on-chain component and run the off-chain `just build` first.
 */
export function getBundledDepositEscrowScript(arbiterKeyHash: string): string {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain component " +
        "(its `just build` writes ../blueprint/plutus.json), then run the " +
        "off-chain `just build`.",
    );
  }
  return getDepositEscrowScript(bundledBlueprint, arbiterKeyHash);
}

/**
 * The arbiter's key hash: 28 bytes of hex. It is public information — the
 * arbiter signs with its own wallet, out of band — but a malformed value
 * would silently produce a script address nobody can spend from.
 */
export function assertValidArbiterKeyHash(arbiterKeyHash: string): void {
  if (!/^[0-9a-fA-F]{56}$/.test(arbiterKeyHash)) {
    throw new Error("arbiterKeyHash must be 28 bytes of hex");
  }
}

/**
 * Where the contract reads the chain and sends transactions. Every Mesh
 * provider (BlockfrostProvider, YaciProvider, ...) is both.
 */
export type DepositEscrowProvider = IFetcher & ISubmitter;

export type DepositEscrowContractInput = {
  provider: DepositEscrowProvider;
  /** The network transactions are built for: "preview", "preprod", "mainnet", or a devnet's `customNetwork(...)`. */
  network: NetworkInput;
  /** The tenant's wallet: it pays the deposit, gets the change, and signs the create-deposit tx. */
  wallet: TxWallet;
  /**
   * The arbiter's key hash (28 bytes of hex) — the deployment constant that
   * fixes the third party of the two-of-three dispute quorum. Public, never a
   * secret: the arbiter signs with its own wallet, out of band.
   */
  arbiterKeyHash: string;
};

export type CreateDepositParams = {
  /** The security-deposit amount to lock at the script address, in lovelace. */
  amountLovelace: bigint;
  /** The landlord's bech32 address — paid out by `ReleaseToLandlord` (ticket B1.2). Must be a key-based address (see `spec/escrow.md`). */
  landlordAddress: string;
  /** The lease's deadline, as POSIX time in milliseconds — matches `EscrowDatum.deadline`. */
  deadline: bigint;
};

/**
 * The escrow's lifecycle state. `in_dispute` is the contested state: the
 * deposit stays locked and only the two-of-three quorum can move it (see
 * `spec/dispute.md`).
 */
export type EscrowState = "active" | "released" | "refunded" | "in_dispute";

/** The escrow datum, as the off-chain side models it. */
export type EscrowDatum = {
  depositAmount: bigint;
  landlord: string;
  tenant: string;
  deadline: bigint;
  state: EscrowState;
};

/** An escrow read from chain: its datum plus the UTxO that carries it. */
export type EscrowStateView = EscrowDatum & { utxo: UTxO };

/** The three parties of a dispute: the two named on the datum, and the arbiter. */
export type DisputeParty = "landlord" | "tenant" | "arbiter";

/** The parties a dispute can be resolved by. */
const DISPUTE_PARTIES: DisputeParty[] = ["landlord", "tenant", "arbiter"];

/**
 * Decode an on-chain `EscrowDatum`.
 *
 * The wire format is `Constr 0 [deposit_amount, landlord, tenant, deadline,
 * state]`, with the state as `Constr 0..3 []` for Active / Released /
 * Refunded / InDispute.
 */
export function decodeEscrowDatum(raw: MeshData, networkId = 0): EscrowDatum {
  const fields = fieldsOf(raw);
  if (fields.length !== 5) {
    throw new Error(`EscrowDatum must have 5 fields, got ${fields.length}`);
  }
  return {
    depositAmount: intOf(fields[0]!),
    landlord: decodeAddress(toBuilderData(fields[1]!), networkId),
    tenant: decodeAddress(toBuilderData(fields[2]!), networkId),
    deadline: intOf(fields[3]!),
    state: stateOf(fields[4]!),
  };
}

/** The lifecycle state, from its constructor tag. */
function stateOf(data: MeshData): EscrowState {
  if (!isConstr(data)) {
    throw new Error("Expected an escrow state in Plutus data");
  }
  switch (Number(data.constructor)) {
    case 0:
      return "active";
    case 1:
      return "released";
    case 2:
      return "refunded";
    case 3:
      return "in_dispute";
    default:
      throw new Error(`Invalid EscrowState constructor: ${data.constructor}`);
  }
}

/**
 * Convert a bech32 address into the Plutus Data shape of Aiken's
 * `cardano/address.Address` (`Constr 0 [payment_credential, stake_credential]`).
 * Only key-based payment credentials are supported: `deposit_escrow`'s
 * `signed_by` check has no way to authorize a script-controlled landlord or
 * tenant (see `spec/escrow.md`, "Actors").
 */
export function addressToPlutusData(bech32: string): Data {
  const { pubKeyHash, stakeCredentialHash, stakeScriptCredentialHash } =
    deserializeAddress(bech32);
  if (!pubKeyHash) {
    throw new Error(
      `Address "${bech32}" has no payment key hash. Only key-based landlord/tenant ` +
        'addresses are supported by this MVP (see spec/escrow.md: "This MVP assumes ' +
        'key-based addresses for both").',
    );
  }
  if (stakeCredentialHash) return mPubKeyAddress(pubKeyHash, stakeCredentialHash);
  if (stakeScriptCredentialHash) {
    return mPubKeyAddress(pubKeyHash, stakeScriptCredentialHash, true);
  }
  return mPubKeyAddress(pubKeyHash);
}

/**
 * Client-side mirror of `is_valid_initial_deposit` in `deposit_escrow.ak`.
 * Throws with a message naming the failed field rather than letting an invalid
 * create-deposit transaction reach the chain. `state == Active` is enforced by
 * construction (`buildInitialDatum` always sets it) so it isn't checked here.
 */
export function assertValidInitialDeposit(params: CreateDepositParams, tenantAddress: string): void {
  if (!(params.amountLovelace > 0n)) {
    throw new Error("amountLovelace must be > 0 (EscrowDatum.deposit_amount > 0)");
  }
  if (!(params.deadline > 0n)) {
    throw new Error("deadline must be > 0 (EscrowDatum.deadline > 0)");
  }
  if (params.landlordAddress === tenantAddress) {
    throw new Error(
      "landlordAddress must differ from the tenant's own address " +
        "(EscrowDatum.landlord != EscrowDatum.tenant)",
    );
  }
}

/**
 * Build the inline `EscrowDatum` (ticket B1.1) for a freshly created deposit:
 * `state: Active`, the escrow's `EscrowState` is the first constructor
 * (`Active | Released | Refunded | InDispute`), so it is Plutus Data's
 * `Constr 0 []`.
 */
export function buildInitialDatum(params: CreateDepositParams, tenantAddress: string): Data {
  return mConStr0([
    params.amountLovelace,
    addressToPlutusData(params.landlordAddress),
    addressToPlutusData(tenantAddress),
    params.deadline,
    mConStr0([]), // EscrowState::Active
  ]);
}

export class DepositEscrowContract {
  private readonly provider: DepositEscrowProvider;
  private readonly wallet: TxWallet;
  private readonly builder: TxBuilder;
  private readonly spendCompiledCode: string;
  private readonly networkId: number;
  private readonly arbiterKeyHash: string;

  constructor(input: DepositEscrowContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.networkId = input.network === "mainnet" ? 1 : 0;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    assertValidArbiterKeyHash(input.arbiterKeyHash);
    this.arbiterKeyHash = input.arbiterKeyHash;
    // The arbiter is part of the validator's identity: the script address
    // depends on it, so the parameter has to be applied before the address is
    // derived.
    this.spendCompiledCode = getBundledDepositEscrowScript(input.arbiterKeyHash);
  }

  /**
   * The `deposit_escrow` script address deposits are locked at. The validator
   * is parameterised with the arbiter's key hash, so the address depends on
   * the deployment's arbiter.
   */
  get scriptAddress(): string {
    return this.builder.scriptAddress({ code: this.spendCompiledCode, version: LANGUAGE_VERSION });
  }

  /**
   * Build the "create deposit" transaction (ticket C1.1): a tenant-signed
   * transaction that pays `amountLovelace` from the tenant's wallet to the
   * `deposit_escrow` script address, with an inline `EscrowDatum { state:
   * Active, .. }` satisfying `is_valid_initial_deposit`. Not gated by the
   * spending validator (see that module's doc comment) — this builder is what
   * keeps the output structurally valid. Returns the built, UNSIGNED
   * transaction: `await built.sign()` then `await built.submit()` (the wallet
   * signs), or hand `built.tx` to your own signer.
   */
  createDeposit = async (params: CreateDepositParams): Promise<BuiltTx> => {
    const tenantAddress = await this.wallet.getChangeAddress();
    assertValidInitialDeposit(params, tenantAddress);
    const datum = buildInitialDatum(params, tenantAddress);

    return this.builder.build(
      [
        output({
          address: this.scriptAddress,
          value: { lovelace: params.amountLovelace },
          datum: { type: "inline", data: datum },
          label: "escrowDeposit",
        }),
      ],
      { payer: this.wallet },
    );
  };

  /**
   * Build the transaction that opens a dispute over the escrow.
   *
   * Either the landlord or the tenant may open it: the deposit does not move,
   * it only leaves bilateral control and enters the two-of-three regime. The
   * opener is declared as a required signer, so the ledger enforces their
   * signature.
   *
   * Returns the built, UNSIGNED transaction: the caller signs it and submits
   * it, as `createDeposit` does.
   */
  startDispute = async (
    escrowUtxo: UTxO,
    openedBy: "landlord" | "tenant",
  ): Promise<BuiltTx> => {
    this.assertEscrowUtxo(escrowUtxo);
    const datum = decodeEscrowDatum(this.rawDatum(escrowUtxo), this.networkId);
    if (datum.state !== "active") {
      throw new Error(`the escrow is not active (state: ${datum.state})`);
    }
    const opener = openedBy === "landlord" ? datum.landlord : datum.tenant;

    return this.builder.build(
      [
        spend.plutus({
          utxo: escrowUtxo,
          script: { code: this.spendCompiledCode, version: LANGUAGE_VERSION },
          // `StartDispute` is the fourth variant of `EscrowRedeemer`.
          redeemer: { data: mConStr3([]) },
          label: "escrow",
        }),
        output({
          address: this.scriptAddress,
          // The deposit stays exactly where it is.
          value: escrowUtxo.output.amount,
          datum: { type: "inline", data: this.disputedDatumData(datum) },
          label: "escrowDisputed",
        }),
        guard.pubKey({ keyHash: this.keyHashOf(opener) }),
      ],
      { payer: this.wallet },
    );
  };

  /**
   * The escrow datum with the state set to `InDispute` and every other field
   * unchanged — the successor the validator expects.
   */
  private disputedDatumData(datum: EscrowDatum): Data {
    return mConStr0([
      datum.depositAmount,
      addressToPlutusData(datum.landlord),
      addressToPlutusData(datum.tenant),
      datum.deadline,
      mConStr3([]), // EscrowState::InDispute
    ]);
  }

  /** The payment key hash of a party, which is how it is counted. */
  private keyHashOf(party: string): string {
    const { pubKeyHash } = deserializeAddress(party);
    if (!pubKeyHash) {
      throw new Error("the landlord/tenant must be a public-key address to be a signatory");
    }
    return pubKeyHash;
  }

  /** The UTxO has to be the escrow's own, carrying its datum. */
  private assertEscrowUtxo(escrowUtxo: UTxO): void {
    if (escrowUtxo.output.address !== this.scriptAddress) {
      throw new Error("the UTxO is not at the deposit_escrow script address");
    }
    if (escrowUtxo.output.plutusData === undefined) {
      throw new Error("the escrow UTxO does not carry an inline datum");
    }
  }

  /**
   * Build the transaction that resolves a dispute with a two-of-three quorum.
   *
   * `signers` names the two distinct parties of {landlord, tenant, arbiter}
   * that sign the resolution, and the party that receives the deposit has to
   * be one of them. The two are declared as required signers, so the ledger
   * enforces both signatures and the local evaluator sees them.
   *
   * Returns the built, UNSIGNED transaction: the caller collects the two
   * signatures and submits it.
   */
  resolveDispute = async (
    escrowUtxo: UTxO,
    params: { toLandlord: boolean; signers: DisputeParty[] },
  ): Promise<BuiltTx> => {
    this.assertEscrowUtxo(escrowUtxo);
    const datum = decodeEscrowDatum(this.rawDatum(escrowUtxo), this.networkId);
    if (datum.state !== "in_dispute") {
      throw new Error(`the escrow is not in dispute (state: ${datum.state})`);
    }
    const parties = this.distinctParties(params.signers);
    const recipient = params.toLandlord ? "landlord" : "tenant";
    if (!parties.includes(recipient)) {
      throw new Error("the party that receives the deposit must be one of the two who sign it");
    }
    const recipientAddress = params.toLandlord ? datum.landlord : datum.tenant;

    return this.builder.build(
      [
        spend.plutus({
          utxo: escrowUtxo,
          script: { code: this.spendCompiledCode, version: LANGUAGE_VERSION },
          // `ResolveDispute` is the fifth variant of `EscrowRedeemer`.
          redeemer: { data: mConStr(4, [mBool(params.toLandlord)]) },
          label: "escrow",
        }),
        output({
          address: recipientAddress,
          // The whole deposit goes to the party that was ruled in favour.
          value: escrowUtxo.output.amount,
          label: "payout",
        }),
        ...parties.map((party) => guard.pubKey({ keyHash: this.keyHashOfParty(party, datum) })),
      ],
      { payer: this.wallet },
    );
  };

  /**
   * The two distinct parties of the quorum. A party repeated, or a party that
   * is not one of the three, does not make a quorum.
   */
  private distinctParties(signers: DisputeParty[]): DisputeParty[] {
    const unique = [...new Set(signers.filter((party) => DISPUTE_PARTIES.includes(party)))];
    if (unique.length !== 2) {
      throw new Error(
        `a dispute resolution needs 2 of the 3 parties (landlord, tenant, arbiter); got ${unique.length}`,
      );
    }
    return unique;
  }

  /** The payment key hash of a party: the arbiter's is a deployment constant. */
  private keyHashOfParty(party: DisputeParty, datum: EscrowDatum): string {
    if (party === "arbiter") return this.arbiterKeyHash;
    return this.keyHashOf(party === "landlord" ? datum.landlord : datum.tenant);
  }

  /**
   * Find the escrow UTxO produced by a `createDeposit` transaction: the output
   * at the `deposit_escrow` script address (the one carrying the inline
   * `EscrowDatum`).
   */
  getEscrowUtxo = async (txHash: string): Promise<UTxO | undefined> => {
    const utxos = await this.provider.fetchUTxOs(txHash);
    const scriptAddress = this.scriptAddress;
    return utxos.find((u) => u.output.address === scriptAddress);
  };

  /**
   * Read the escrow's current state from chain: its decoded datum and the
   * UTxO that carries it, or `undefined` when there is no escrow.
   *
   * This is the interface the dashboards (D1.1, D2.2) consume.
   */
  readEscrowState = async (): Promise<EscrowStateView | undefined> => {
    const utxos = await this.provider.fetchAddressUTxOs(this.scriptAddress);
    const utxo = utxos.find((candidate) => candidate.output.plutusData !== undefined);
    if (utxo === undefined) return undefined;
    return { ...decodeEscrowDatum(this.rawDatum(utxo), this.networkId), utxo };
  };

  private rawDatum(utxo: UTxO): MeshData {
    const cbor = utxo.output.plutusData;
    if (cbor === undefined) {
      throw new Error("The escrow UTxO does not carry an inline datum");
    }
    return deserializeDatum<MeshData>(cbor);
  }
}
