import { core, deserializeAddress } from "@meshsdk/core";
import type { Data } from "@meshsdk/core";

// Plutus data codec shared by the escrow and the periodic-payment protocols.
//
// Both encode the same Aiken shapes — `Address`, `Bool`, `Option` — so there
// is one codec for both rather than one per module. Two facts the encodings
// depend on:
//
// - Aiken's builtin `Option` is `Some(x)` = Constr 0 [x], `None` = Constr 1 [].
// - Aiken's `Bool` is `False` = Constr 0 [], `True` = Constr 1 [].
// - Aiken's `Address` is `Constr 0 [payment_credential, stake_credential]`,
//   where the stake credential is `Some(Inline(Credential))` or `None`.

export type MeshConstr = { constructor: bigint; fields: MeshData[] };

export type MeshData =
  | MeshConstr
  | { int: bigint }
  | { bytes: string }
  | { list: MeshData[] }
  | { map: Array<[MeshData, MeshData]> };

// `"constructor" in data` matches every object (Object.prototype has it), so
// narrow on the unique `fields` key instead.
export function isConstr(data: MeshData): data is MeshConstr {
  return "constructor" in data && "fields" in data;
}

export function fieldsOf(data: MeshData): MeshData[] {
  if (isConstr(data)) return data.fields;
  throw new Error("Expected a constructor in Plutus data");
}

export function intOf(data: MeshData): bigint {
  if ("int" in data) return data.int;
  throw new Error("Expected an integer in Plutus data");
}

export function bytesOf(data: MeshData): string {
  if ("bytes" in data) return data.bytes;
  throw new Error("Expected bytes in Plutus data");
}

export function listOf(data: MeshData): MeshData[] {
  if ("list" in data) return data.list;
  throw new Error("Expected a list in Plutus data");
}

export function boolOf(data: MeshData): boolean {
  // Aiken encodes Bool as False = tag 0, True = tag 1.
  if (isConstr(data)) {
    if (data.constructor === 0n) return false;
    if (data.constructor === 1n) return true;
    throw new Error(`Invalid Bool constructor: ${data.constructor}`);
  }
  throw new Error("Expected a boolean in Plutus data");
}

export function safeInt(value: bigint, field: string): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) {
    throw new Error(`${field} is outside the safe integer range`);
  }
  return n;
}

/** Turn Mesh's decoded datum shape back into TxBuilder input data. */
export function toBuilderData(data: MeshData): Data {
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

function credentialData(hash: string, isScript: boolean): Data {
  // Credential = VerificationKey(tag 0) | Script(tag 1), one hash field.
  return { alternative: isScript ? 1 : 0, fields: [hash] };
}

/**
 * Encode an on-chain `Address` as Plutus data.
 *
 * Aiken's `Address` is `{ payment_credential, stake_credential:
 * Option<StakeCredential> }`, where `StakeCredential` is `Inline(Credential)`
 * or `Pointer(...)`. Mesh's `mPubKeyAddress`/`mScriptAddress` mishandle a
 * script stake credential, so the shape is encoded by hand.
 */
export function addressData(address: string): Data {
  const decoded = deserializeAddress(address);
  if (decoded.pubKeyHash === "" && decoded.scriptHash === "") {
    throw new Error(`Unsupported address (no payment credential): ${address}`);
  }
  const payment = decoded.pubKeyHash
    ? credentialData(decoded.pubKeyHash, false)
    : credentialData(decoded.scriptHash, true);
  const stakeCredential = decoded.stakeCredentialHash
    ? credentialData(decoded.stakeCredentialHash, false)
    : decoded.stakeScriptCredentialHash
      ? credentialData(decoded.stakeScriptCredentialHash, true)
      : undefined;
  // Some(Inline(credential)) or None.
  const stake: Data = stakeCredential
    ? { alternative: 0, fields: [{ alternative: 0, fields: [stakeCredential] }] }
    : { alternative: 1, fields: [] };
  return { alternative: 0, fields: [payment, stake] };
}

/** Decode an on-chain `Address` back to bech32 for the given network. */
export function decodeAddress(data: Data, networkId: number): string {
  const addressFields = (data as { fields: Data[] }).fields;
  const payment = addressFields[0] as { alternative: number; fields: Data[] };
  const stake = addressFields[1] as { alternative: number; fields: Data[] };
  const paymentHash = payment.fields[0] as string;
  // Some(Inline(Credential(hash))): Option -> StakeCredential -> Credential.
  const stakeCredential =
    stake.alternative === 0
      ? (stake.fields[0] as { alternative: number; fields: Data[] })
      : undefined;
  const credential = stakeCredential
    ? (stakeCredential.fields[0] as { alternative: number; fields: Data[] })
    : undefined;
  const stakeKey =
    credential?.alternative === 0 ? (credential.fields[0] as string) : undefined;
  const stakeScript =
    credential?.alternative === 1 ? (credential.fields[0] as string) : undefined;
  const paymentCredential =
    payment.alternative === 0 ? { pubKeyHash: paymentHash } : { scriptHash: paymentHash };
  return core.serializeAddress(
    {
      ...paymentCredential,
      stakeCredentialHash: stakeKey,
      stakeScriptCredentialHash: stakeScript,
    },
    networkId,
  );
}
