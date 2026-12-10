import {
  applyParamsToScript,
  builtinByteString,
  BuiltTx,
  deserializeAddress,
  deserializeDatum,
  IFetcher,
  ISubmitter,
  mBool,
  mConStr0,
  mConStr1,
  mint,
  mPubKeyAddress,
  mScriptAddress,
  NetworkInput,
  output,
  outputReference,
  resolveScriptHash,
  spend,
  stringToHex,
  TxBuilder,
  TxWallet,
  UTxO,
  validity,
} from "@meshsdk/core";
import type { Data } from "@meshsdk/core";

import { bundledBlueprint, findValidator, LANGUAGE_VERSION } from "./contract.js";

// Core, framework-agnostic bindings for the periodic-payment protocol (tickets
// C2.1/C2.2). No Node-only dependencies: safe to import from a browser. The
// blueprint is bundled at build time, so consumers never supply validators.

/** Asset name of the schedule's thread token. */
export const THREAD_NAME = "RentChainSchedule";

/**
 * How long a built payment transaction stays valid. Kept short enough to stay
 * inside a local devnet's time-translation horizon.
 */
const TX_VALIDITY_MS = 2 * 60_000;

/** Lower-bound slack so slot rounding never pushes the range past `paid_at`. */
const VALIDITY_SLACK_MS = 5_000;

export type PaymentAsset = {
  /** Policy id in hex; empty for lovelace. */
  policyId: string;
  /** Asset name in hex; empty for lovelace. */
  assetName: string;
};

export type PaymentRecord = {
  index: number;
  due: number;
  paidAt: number;
  amount: bigint;
};

/** Full schedule datum as the off-chain side models it. */
export type PaymentDatum = {
  tenant: string;
  landlord: string;
  asset: PaymentAsset;
  amount: bigint;
  period: number;
  nextDue: number;
  payments: PaymentRecord[];
  arrears: boolean;
};

/**
 * Terms needed to create a schedule; history and arrears start empty.
 * `tenant` must be a public-key address: the validator requires every payment
 * to spend an input owned by this key.
 */
export type PaymentTerms = Omit<PaymentDatum, "payments" | "arrears">;

/** Scripts and identifiers derived from a schedule's seed UTxO. */
export type PaymentScripts = {
  scheduleScript: string;
  policyId: string;
  paymentScript: string;
  paymentAddress: string;
  /** Full unit of the schedule token (policy id + hex token name). */
  threadUnit: string;
  threadNameHex: string;
};

/** Typed view of a schedule read from chain, without the address fields. */
export type PaymentState = {
  utxo: UTxO;
  asset: PaymentAsset;
  amount: bigint;
  period: number;
  nextDue: number;
  payments: PaymentRecord[];
  /** The flag last written by `CheckArrears`. */
  arrears: boolean;
  /** Whether the next period is already overdue at read time. */
  inArrears: boolean;
};

/** The two compiled validators this flow needs. */
export type PaymentValidators = {
  schedule: string;
  payment: string;
};

/** Pull the payment scripts out of a bundled CIP-57 blueprint. */
export function getPaymentValidators(): PaymentValidators {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain component " +
        "(its `just build` writes ../blueprint/plutus.json), then run the " +
        "off-chain `just build`.",
    );
  }
  return {
    schedule: findValidator(bundledBlueprint, "payment_schedule.mint"),
    payment: findValidator(bundledBlueprint, "payment.spend"),
  };
}

/** Where the contract reads the chain and sends transactions. */
export type PaymentProvider = IFetcher & ISubmitter;

export type PaymentContractInput = {
  provider: PaymentProvider;
  network: NetworkInput;
  wallet: TxWallet;
};

// --------------------------- Plutus data helpers ------------------------------

type MeshConstr = { constructor: bigint; fields: MeshData[] };

type MeshData =
  | MeshConstr
  | { int: bigint }
  | { bytes: string }
  | { list: MeshData[] }
  | { map: Array<[MeshData, MeshData]> };

// `"constructor" in data` matches every object (Object.prototype has it), so
// narrow on the unique `fields` key instead.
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

function listOf(data: MeshData): MeshData[] {
  if ("list" in data) return data.list;
  throw new Error("Expected a list in Plutus data");
}

function boolOf(data: MeshData): boolean {
  // Aiken encodes Bool as False = tag 0, True = tag 1.
  if (isConstr(data)) return data.constructor === 1n;
  throw new Error("Expected a boolean in Plutus data");
}

/** Turn Mesh's decoded datum shape back into TxBuilder input data. */
function toBuilderData(data: MeshData): Data {
  if ("int" in data) return data.int;
  if ("bytes" in data) return data.bytes;
  if ("list" in data) return data.list.map(toBuilderData);
  if (isConstr(data)) {
    return {
      alternative: Number(data.constructor),
      fields: data.fields.map(toBuilderData),
    };
  }
  throw new Error("Unsupported Plutus data");
}

function addressData(address: string): Data {
  // Aiken's Address is { payment_credential, stake_credential:
  // Option<StakeCredential> }, where StakeCredential is Inline(Credential) or
  // Pointer(...). Mesh's helpers encode exactly that shape for key/script
  // payment and stake credentials.
  const decoded = deserializeAddress(address);
  if (decoded.pubKeyHash) {
    return mPubKeyAddress(decoded.pubKeyHash, decoded.stakeCredentialHash || undefined);
  }
  return mScriptAddress(
    decoded.scriptHash,
    decoded.stakeCredentialHash || decoded.stakeScriptCredentialHash || undefined,
  );
}

/** Encode a full `PaymentDatum` as the builder's Plutus data. */
export function encodeDatum(datum: PaymentDatum): Data {
  return mConStr0([
    addressData(datum.tenant),
    addressData(datum.landlord),
    mConStr0([datum.asset.policyId, datum.asset.assetName]),
    datum.amount,
    datum.period,
    datum.nextDue,
    datum.payments.map((p) => mConStr0([p.index, p.due, p.paidAt, p.amount])),
    mBool(datum.arrears),
  ]);
}

/** Typed fields decoded from a raw on-chain datum. */
export type DecodedDatum = Omit<PaymentDatum, "tenant" | "landlord">;

export function decodeDatum(raw: MeshData): DecodedDatum {
  const fields = fieldsOf(raw);
  if (fields.length !== 8) {
    throw new Error(`PaymentDatum must have 8 fields, got ${fields.length}`);
  }
  const assetFields = fieldsOf(fields[2]!);
  return {
    asset: {
      policyId: bytesOf(assetFields[0]!),
      assetName: bytesOf(assetFields[1]!),
    },
    amount: intOf(fields[3]!),
    period: Number(intOf(fields[4]!)),
    nextDue: Number(intOf(fields[5]!)),
    payments: listOf(fields[6]!).map((record) => {
      const recordFields = fieldsOf(record);
      return {
        index: Number(intOf(recordFields[0]!)),
        due: Number(intOf(recordFields[1]!)),
        paidAt: Number(intOf(recordFields[2]!)),
        amount: intOf(recordFields[3]!),
      };
    }),
    arrears: boolOf(fields[7]!),
  };
}

/** Derive the post-payment datum, preserving the raw address and asset fields. */
export function nextDatumData(
  raw: MeshData,
  decoded: DecodedDatum,
  paidAt: number,
): Data {
  const fields = fieldsOf(raw);
  const record = mConStr0([
    decoded.payments.length,
    decoded.nextDue,
    paidAt,
    decoded.amount,
  ]);
  return mConStr0([
    toBuilderData(fields[0]!),
    toBuilderData(fields[1]!),
    toBuilderData(fields[2]!),
    toBuilderData(fields[3]!),
    toBuilderData(fields[4]!),
    decoded.nextDue + decoded.period,
    [...listOf(fields[6]!).map(toBuilderData), record],
    mBool(false),
  ]);
}

/** Derive the datum that flags the schedule as overdue. */
export function arrearsDatumData(raw: MeshData): Data {
  const fields = fieldsOf(raw);
  return mConStr0([
    toBuilderData(fields[0]!),
    toBuilderData(fields[1]!),
    toBuilderData(fields[2]!),
    toBuilderData(fields[3]!),
    toBuilderData(fields[4]!),
    toBuilderData(fields[5]!),
    toBuilderData(fields[6]!),
    mBool(true),
  ]);
}

function valueFor(asset: PaymentAsset, amount: bigint): Record<string, bigint> {
  if (asset.policyId === "" && asset.assetName === "") return { lovelace: amount };
  return { [asset.policyId + asset.assetName]: amount };
}

// --------------------------------- contract -----------------------------------

export class PaymentContract {
  private readonly provider: PaymentProvider;
  private readonly wallet: TxWallet;
  private readonly builder: TxBuilder;
  private readonly scheduleCompiledCode: string;
  private readonly paymentCompiledCode: string;

  constructor(input: PaymentContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.builder = new TxBuilder({
      network: input.network,
      provider: input.provider,
    });
    const validators = getPaymentValidators();
    this.scheduleCompiledCode = validators.schedule;
    this.paymentCompiledCode = validators.payment;
  }

  /**
   * Derive the schedule token policy, payment script and script address for a
   * seed UTxO. Pure: no wallet or network access.
   */
  getScripts(seedUtxo: { txHash: string; outputIndex: number }): PaymentScripts {
    const threadNameHex = stringToHex(THREAD_NAME);
    const scheduleScript = applyParamsToScript(
      this.scheduleCompiledCode,
      [
        builtinByteString(threadNameHex),
        outputReference(seedUtxo.txHash, seedUtxo.outputIndex),
      ],
      "JSON",
    );
    const policyId = resolveScriptHash(scheduleScript, LANGUAGE_VERSION);
    const paymentScript = applyParamsToScript(this.paymentCompiledCode, [
      policyId,
      threadNameHex,
    ]);
    const paymentAddress = this.builder.scriptAddress({
      code: paymentScript,
      version: LANGUAGE_VERSION,
    });
    return {
      scheduleScript,
      policyId,
      paymentScript,
      paymentAddress,
      threadUnit: policyId + threadNameHex,
      threadNameHex,
    };
  }

  /**
   * Build the transaction that creates a schedule: mint the unique thread
   * token from the wallet's first UTxO as seed and lock the initial datum.
   * Returns the unsigned transaction and the derived scripts.
   */
  createSchedule = async (
    terms: PaymentTerms,
  ): Promise<{ built: BuiltTx; scripts: PaymentScripts }> => {
    const { utxos } = await this.builder.readPayer(this.wallet);
    const seed = utxos[0];
    if (seed === undefined) throw new Error("No UTxOs found in wallet");
    const scripts = this.getScripts(seed);
    const datum = encodeDatum({
      ...terms,
      payments: [],
      arrears: false,
    });

    const built = await this.builder.build(
      [
        spend.pubKey({ utxo: seed, label: "seed" }),
        mint.plutus({
          script: { code: scripts.scheduleScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr0([]) },
          assets: { [scripts.threadNameHex]: 1n },
        }),
        output({
          address: scripts.paymentAddress,
          value: { [scripts.threadUnit]: 1n },
          datum: { type: "inline", data: datum },
          label: "state",
        }),
      ],
      { payer: this.wallet },
    );
    return { built, scripts };
  };

  /**
   * Build the transaction that registers one payment. The tenant's wallet pays
   * the rent to `landlord` and recreates the state UTxO with the appended
   * receipt.
   */
  registerPayment = async (
    stateUtxo: UTxO,
    scripts: PaymentScripts,
    options: { landlord: string; paidAt?: number },
  ): Promise<BuiltTx> => {
    const raw = this.rawDatum(stateUtxo);
    const decoded = decodeDatum(raw);
    const paidAt = options.paidAt ?? Date.now();

    return this.builder.build(
      [
        spend.plutus({
          utxo: stateUtxo,
          script: { code: scripts.paymentScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr0([paidAt]) },
          label: "state-in",
        }),
        output({
          address: options.landlord,
          value: valueFor(decoded.asset, decoded.amount),
          label: "rent",
        }),
        output({
          address: scripts.paymentAddress,
          value: { [scripts.threadUnit]: 1n },
          datum: {
            type: "inline",
            data: nextDatumData(raw, decoded, paidAt),
          },
          label: "state-out",
        }),
        validity({
          from: paidAt - VALIDITY_SLACK_MS,
          until: paidAt + TX_VALIDITY_MS,
        }),
      ],
      { payer: this.wallet },
    );
  };

  /**
   * Build the transaction that flags an overdue schedule. Valid only once the
   * transaction is provably past `next_due`; moves no funds.
   */
  checkArrears = async (
    stateUtxo: UTxO,
    scripts: PaymentScripts,
    options: { at?: number } = {},
  ): Promise<BuiltTx> => {
    const raw = this.rawDatum(stateUtxo);
    const decoded = decodeDatum(raw);
    const at = options.at ?? Date.now();
    const from = decoded.nextDue + 1;

    return this.builder.build(
      [
        spend.plutus({
          utxo: stateUtxo,
          script: { code: scripts.paymentScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr1([]) },
          label: "state-in",
        }),
        output({
          address: scripts.paymentAddress,
          value: { [scripts.threadUnit]: 1n },
          datum: { type: "inline", data: arrearsDatumData(raw) },
          label: "state-out",
        }),
        validity({ from, until: Math.max(at, from) + TX_VALIDITY_MS }),
      ],
      { payer: this.wallet },
    );
  };

  /** Read the schedule's current state, or `undefined` if none exists yet. */
  readState = async (
    scripts: PaymentScripts,
  ): Promise<PaymentState | undefined> => {
    const utxos = await this.provider.fetchAddressUTxOs(scripts.paymentAddress);
    const utxo = utxos.find((candidate) =>
      candidate.output.amount.some(
        (asset) => asset.unit === scripts.threadUnit && BigInt(asset.quantity) === 1n,
      ),
    );
    if (utxo === undefined) return undefined;

    const decoded = decodeDatum(this.rawDatum(utxo));
    return {
      utxo,
      ...decoded,
      inArrears: Date.now() > decoded.nextDue,
    };
  };

  private rawDatum(utxo: UTxO): MeshData {
    const cbor = utxo.output.plutusData;
    if (cbor === undefined) {
      throw new Error("The state UTxO does not carry an inline datum");
    }
    return deserializeDatum<MeshData>(cbor);
  }
}
