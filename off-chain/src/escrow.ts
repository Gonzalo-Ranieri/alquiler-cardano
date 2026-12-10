import {
  BuiltTx,
  core,
  Data,
  deserializeAddress,
  deserializeDatum,
  guard,
  IFetcher,
  ISubmitter,
  mConStr0,
  mConStr1,
  mConStr2,
  mPubKeyAddress,
  NetworkInput,
  output,
  spend,
  TxBuilder,
  TxWallet,
  UTxO,
  validity,
} from "@meshsdk/core";

import { Blueprint, bundledBlueprint, findValidator, LANGUAGE_VERSION } from "./contract.js";

// Off-chain builders for the deposit-escrow protocol: "create deposit" (ticket
// C1.1) and the release/refund transactions that close out its lifecycle
// (ticket C1.2, Phase 2 — off-chain builders). Framework-agnostic (no
// Node-only dependencies), like contract.ts, so it is safe to import from a
// frontend too.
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
//
// `release` and `refund` (ticket C1.2) spend the escrow UTxO instead, with the
// `ReleaseToLandlord` / `RefundToTenant` redeemers the same validator enforces
// (see `spec/escrow.md`, "Rules enforced"): both require `state == Active`,
// which `assertActiveEscrow` below checks client-side for the same
// fail-fast-before-building reason, mirroring `assertValidInitialDeposit`.
// Beyond that client-side check, an unmet on-chain condition (a missing
// signature, an insufficient payout) fails gracefully too: `TxBuilder.build`
// evaluates the script locally before balancing, so a rejected redeemer
// surfaces as a thrown `TxBuildError`/`ScriptEvaluationError` from `build()`
// itself, not as a cryptic failure after submission.

/** Find the `deposit_escrow` spending validator's compiled code in a blueprint. */
export function getDepositEscrowValidator(blueprint: Blueprint): string {
  return findValidator(blueprint, "deposit_escrow.spend");
}

/**
 * The `deposit_escrow` validator's compiled code, from the blueprint bundled at
 * build time. Throws if none was bundled — build the on-chain component and
 * run the off-chain `just build` first.
 */
export function getBundledDepositEscrowValidator(): string {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain component " +
        "(its `just build` writes ../blueprint/plutus.json), then run the " +
        "off-chain `just build`.",
    );
  }
  return getDepositEscrowValidator(bundledBlueprint);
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
  /**
   * The wallet that pays fees/collateral for a built transaction and signs it
   * as one of its required signers: the tenant for `createDeposit` (it also
   * funds the deposit). For `release`/`refund` either party's wallet may be
   * used here — whichever is initiating the transaction; the other required
   * signer (per `spec/escrow.md`) co-signs the returned `BuiltTx` — e.g.
   * `await built.sign({ signers: otherPartyWallet, partial: true })` — before
   * `built.submit()`.
   */
  wallet: TxWallet;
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

// --------------------------- Datum decoding (C1.2) ----------------------------
//
// `release`/`refund` need the landlord/tenant addresses and current state out
// of the escrow UTxO's inline datum to build their outputs, redeemers and
// required-signer guards. Mirrors payment.ts's own MeshData decode helpers
// (`fieldsOf`/`intOf`/`bytesOf`/`decodeAddress`) for the same reason: Mesh
// deserializes an inline datum into `{ constructor, fields }` / `{ int }` /
// `{ bytes }` nodes, not the builder's own `Data` shape, so decoding needs its
// own small reader. `EscrowDatum`'s `Address` fields share the exact
// `cardano/address.Address` shape payment.ts's `addressData`/`decodeAddress`
// already handle, just reached from the other direction here (`mPubKeyAddress`
// at encode time in `addressToPlutusData` above, rather than a hand-built
// `Data` literal) — the two are byte-for-byte the same Plutus data layout.

type MeshConstr = { constructor: bigint; fields: MeshData[] };
type MeshData = MeshConstr | { int: bigint } | { bytes: string } | { list: MeshData[] };

function isConstr(data: MeshData): data is MeshConstr {
  return "constructor" in data && "fields" in data;
}

function fieldsOf(data: MeshData): MeshData[] {
  if (isConstr(data)) return data.fields;
  throw new Error("Expected a constructor in Plutus data");
}

function intOf(data: MeshData): bigint {
  if ("int" in data) return data.int;
  throw new Error("Expected an integer in Plutus data");
}

function bytesOf(data: MeshData): string {
  if ("bytes" in data) return data.bytes;
  throw new Error("Expected bytes in Plutus data");
}

/**
 * Decode a `cardano/address.Address` Plutus-data node back to a bech32
 * address: `Constr 0 [payment_credential, stake_credential]`, where
 * `stake_credential` is `None` (`Constr 1 []`) or `Some(Inline(credential))`
 * (`Constr 0 [Constr 0 [credential]]`), and a credential is a verification key
 * (`Constr 0 [hash]`) or a script (`Constr 1 [hash]`). Only a verification-key
 * payment credential is expected here — `addressToPlutusData` above never
 * encodes a script-controlled landlord/tenant (see `spec/escrow.md`, "Actors")
 * — but the stake part may be a key or a script either way.
 */
function decodeAddress(data: MeshData, networkId: number): string {
  const [payment, stake] = fieldsOf(data);
  const paymentFields = fieldsOf(payment!);
  const paymentHash = bytesOf(paymentFields[0]!);
  if (isConstr(payment!) && payment.constructor === 1n) {
    throw new Error(
      `Expected a key-based payment credential (got a script hash ${paymentHash}); ` +
        'only key-based landlord/tenant addresses are supported (see spec/escrow.md).',
    );
  }

  let stakeCredentialHash: string | undefined;
  let stakeScriptCredentialHash: string | undefined;
  if (isConstr(stake!) && stake.constructor === 0n) {
    const inline = fieldsOf(stake!)[0]!;
    const credential = fieldsOf(inline)[0]!;
    const hash = bytesOf(fieldsOf(credential)[0]!);
    if (isConstr(credential) && credential.constructor === 1n) {
      stakeScriptCredentialHash = hash;
    } else {
      stakeCredentialHash = hash;
    }
  }

  return core.serializeAddress(
    { pubKeyHash: paymentHash, stakeCredentialHash, stakeScriptCredentialHash },
    networkId,
  );
}

/** Mirrors `EscrowState` in `escrow.ak`: `Active | Released | Refunded | InDispute`, in that constructor order. */
export type EscrowState = "Active" | "Released" | "Refunded" | "InDispute";

const ESCROW_STATES: readonly EscrowState[] = ["Active", "Released", "Refunded", "InDispute"];

function decodeEscrowState(data: MeshData): EscrowState {
  if (!isConstr(data)) throw new Error("Expected an EscrowState constructor");
  const state = ESCROW_STATES[Number(data.constructor)];
  if (state === undefined) {
    throw new Error(`Unknown EscrowState constructor: ${data.constructor}`);
  }
  return state;
}

/** The off-chain mirror of `EscrowDatum` (`escrow.ak`), decoded from an escrow UTxO's inline datum. */
export type DecodedEscrowDatum = {
  depositAmount: bigint;
  landlordAddress: string;
  tenantAddress: string;
  /** POSIX time in milliseconds — matches `EscrowDatum.deadline`. */
  deadline: bigint;
  state: EscrowState;
};

/** Decode the inline `EscrowDatum` carried by an escrow UTxO (see `getEscrowUtxo`). */
export function decodeEscrowDatum(utxo: UTxO, networkId: number): DecodedEscrowDatum {
  const cbor = utxo.output.plutusData;
  if (cbor === undefined) {
    throw new Error("The escrow UTxO does not carry an inline datum");
  }
  const fields = fieldsOf(deserializeDatum<MeshData>(cbor));
  if (fields.length !== 5) {
    throw new Error(`EscrowDatum must have 5 fields, got ${fields.length}`);
  }
  return {
    depositAmount: intOf(fields[0]!),
    landlordAddress: decodeAddress(fields[1]!, networkId),
    tenantAddress: decodeAddress(fields[2]!, networkId),
    deadline: intOf(fields[3]!),
    state: decodeEscrowState(fields[4]!),
  };
}

/**
 * Client-side mirror of `deposit_escrow`'s `datum.state == Active`
 * precondition, shared by `ReleaseToLandlord` and `RefundToTenant` (see
 * `spec/escrow.md`, "Rules enforced"). Throws with a message naming the
 * current state rather than letting `release`/`refund` build a transaction
 * the validator can only reject after evaluation (see the module doc comment
 * above, "fails gracefully").
 */
function assertActiveEscrow(datum: DecodedEscrowDatum, action: "release" | "refund"): void {
  if (datum.state !== "Active") {
    throw new Error(
      `Cannot ${action} this escrow: its state is "${datum.state}", not "Active" ` +
        "(deposit_escrow requires datum.state == Active for both ReleaseToLandlord and RefundToTenant).",
    );
  }
}

export type RefundParams = {
  /**
   * POSIX time (ms) used to decide which `RefundToTenant` branch to build —
   * and, in the post-deadline branch, as the transaction's validity lower
   * bound. Defaults to `Date.now()`. At or before `datum.deadline` only the
   * early, both-parties-consent branch is ever valid on-chain (see
   * `spec/escrow.md`), so this is the one input needed to pick correctly.
   */
  at?: number;
};

/**
 * Which of `RefundToTenant`'s two valid branches (see `spec/escrow.md`,
 * "Rules enforced") applies at `at`: `"earlyWithConsent"` requires both
 * tenant and landlord signatures and no validity bound; `"afterDeadline"`
 * requires only the tenant to sign, with the transaction's validity range
 * starting strictly after `deadline`. Pure and exported separately from
 * `refund` so the branch choice is unit-testable without building a real
 * transaction (see `escrow.test.ts`).
 */
export type RefundBranch = "earlyWithConsent" | "afterDeadline";

export function pickRefundBranch(
  datum: Pick<DecodedEscrowDatum, "deadline">,
  at: number | bigint,
): RefundBranch {
  return BigInt(at) > datum.deadline ? "afterDeadline" : "earlyWithConsent";
}

export class DepositEscrowContract {
  private readonly provider: DepositEscrowProvider;
  private readonly wallet: TxWallet;
  private readonly builder: TxBuilder;
  private readonly networkId: number;
  private readonly spendCompiledCode: string;

  constructor(input: DepositEscrowContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    // Testnets (preview/preprod) and every devnet share network id 0; only
    // "mainnet" is 1. Matches payment.ts's PaymentContract.
    this.networkId = input.network === "mainnet" ? 1 : 0;
    this.spendCompiledCode = getBundledDepositEscrowValidator();
  }

  /**
   * The `deposit_escrow` script address deposits are locked at. The validator
   * is unparameterized (see `spec/escrow.md`), so this address is the same for
   * every lease.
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
   * Find the escrow UTxO produced by a `createDeposit` transaction: the output
   * at the `deposit_escrow` script address (the one carrying the inline
   * `EscrowDatum`).
   */
  getEscrowUtxo = async (txHash: string): Promise<UTxO | undefined> => {
    const utxos = await this.provider.fetchUTxOs(txHash);
    const scriptAddress = this.scriptAddress;
    return utxos.find((u) => u.output.address === scriptAddress);
  };

  /** Decode the inline `EscrowDatum` of an escrow UTxO, on this contract's network. */
  decodeDatum = (escrowUtxo: UTxO): DecodedEscrowDatum => {
    return decodeEscrowDatum(escrowUtxo, this.networkId);
  };

  /**
   * Build the "release to landlord" transaction (ticket C1.2): spends
   * `escrowUtxo` with the `ReleaseToLandlord` redeemer, paying the full
   * `deposit_amount` to the landlord. The validator (see `spec/escrow.md`)
   * requires both landlord and tenant to sign — there is no on-chain damages
   * oracle, so mutual consent is the only enforceable form of "the agreed
   * condition is met" — so this builder adds both as required signers
   * (`guard.pubKey`) regardless of which one is this contract's own `wallet`.
   * Returns the built, UNSIGNED transaction: the payer (`wallet`) signs with
   * `await built.sign()`, the other party co-signs with
   * `await built.sign({ signers: otherPartyWallet, partial: true })`, then
   * `await built.submit()`. Throws client-side (see `assertActiveEscrow`) if
   * the escrow isn't `Active`, and lets `build()` surface any other rejection
   * (a missing signature, a short payout) as a thrown error instead of a
   * silently-invalid transaction.
   */
  release = async (escrowUtxo: UTxO): Promise<BuiltTx> => {
    const datum = this.decodeDatum(escrowUtxo);
    assertActiveEscrow(datum, "release");

    return this.builder.build(
      [
        spend.plutus({
          utxo: escrowUtxo,
          script: { code: this.spendCompiledCode, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr1([]) }, // EscrowRedeemer::ReleaseToLandlord
          label: "escrowRelease",
        }),
        output({
          address: datum.landlordAddress,
          value: { lovelace: datum.depositAmount },
          label: "landlordPayout",
        }),
        guard.pubKey({ address: datum.landlordAddress }),
        guard.pubKey({ address: datum.tenantAddress }),
      ],
      { payer: this.wallet },
    );
  };

  /**
   * Build the "refund to tenant" transaction (ticket C1.2): spends
   * `escrowUtxo` with the `RefundToTenant` redeemer, paying the full
   * `deposit_amount` back to the tenant. Picks whichever of the validator's
   * two valid branches (see `spec/escrow.md`) applies at `options.at` (default
   * `Date.now()`) against `datum.deadline`:
   *
   * - **At or before the deadline**: only the early, both-parties-consent
   *   branch is valid on-chain, so both tenant and landlord are required
   *   signers and no validity bound is added.
   * - **After the deadline**: the undisputed default — only the tenant is a
   *   required signer, and the transaction's validity range is set to start
   *   strictly after `datum.deadline` (`validity({ from: deadline + 1 })`),
   *   which is what `interval.is_entirely_after` on the validator's side
   *   requires.
   *
   * Returns the built, UNSIGNED transaction, as `release` does: the payer
   * signs, the other required signer (only in the before-deadline branch)
   * co-signs with `partial: true`, then `submit()`.
   */
  refund = async (escrowUtxo: UTxO, options: RefundParams = {}): Promise<BuiltTx> => {
    const datum = this.decodeDatum(escrowUtxo);
    assertActiveEscrow(datum, "refund");
    const at = options.at ?? Date.now();
    const branch = pickRefundBranch(datum, at);

    return this.builder.build(
      [
        spend.plutus({
          utxo: escrowUtxo,
          script: { code: this.spendCompiledCode, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr2([]) }, // EscrowRedeemer::RefundToTenant
          label: "escrowRefund",
        }),
        output({
          address: datum.tenantAddress,
          value: { lovelace: datum.depositAmount },
          label: "tenantPayout",
        }),
        guard.pubKey({ address: datum.tenantAddress }),
        ...(branch === "afterDeadline"
          ? [validity({ from: datum.deadline + 1n })]
          : [guard.pubKey({ address: datum.landlordAddress })]),
      ],
      { payer: this.wallet },
    );
  };
}
