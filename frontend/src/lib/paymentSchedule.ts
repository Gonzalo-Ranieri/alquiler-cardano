import type { IFetcher } from '@meshsdk/core'
import type { PaymentContract, PaymentScripts } from 'alquiler-cardano-off-chain'

// Finding the rent schedule on chain.
//
// The `payment_schedule` minting policy is parameterised with the *seed* UTxO
// — the first UTxO the tenant spent when the schedule was created. The
// payment script, its policy id and its address are all derived from that
// seed, so to read a schedule from the browser the frontend has to know which
// UTxO seeded it.
//
// The seed is not recorded anywhere except the creation transaction: it is one
// of that transaction's inputs. So the frontend derives the scripts for every
// input of the creation transaction and keeps the one whose script address
// actually holds a schedule token. Nothing is hardcoded, and a deployment on
// another network only needs its own creation transaction hash.

export type SeedRef = {
  txHash: string
  outputIndex: number
}

/**
 * The output references of a transaction's inputs.
 *
 * Providers answer in two shapes: Mesh's own UTxO (`input.txHash`) and
 * Blockfrost's raw one (`tx_hash`). Both are accepted, so the same code works
 * against Demeter and against a local devnet.
 */
export function seedRefsFromInputs(inputs: readonly unknown[]): SeedRef[] {
  const refs: SeedRef[] = []
  for (const raw of inputs) {
    if (typeof raw !== 'object' || raw === null) continue
    const input = raw as {
      input?: { txHash?: unknown; outputIndex?: unknown }
      tx_hash?: unknown
      output_index?: unknown
    }
    const txHash =
      typeof input.input?.txHash === 'string'
        ? input.input.txHash
        : typeof input.tx_hash === 'string'
          ? input.tx_hash
          : undefined
    const outputIndex =
      typeof input.input?.outputIndex === 'number'
        ? input.input.outputIndex
        : typeof input.output_index === 'number'
          ? input.output_index
          : undefined
    if (txHash !== undefined && outputIndex !== undefined) {
      refs.push({ txHash, outputIndex })
    }
  }
  return refs
}

/** A 32-byte hex hash, the only shape a transaction hash has. */
const TX_HASH = /^[0-9a-f]{64}$/i

/**
 * Parse `VITE_PAYMENT_SEED` (`<64 hex>:<index>`).
 *
 * Returns `undefined` for anything that is not exactly that: a missing index,
 * a negative one, a trailing segment, or a hash that is not 32 bytes. Guessing
 * at a malformed value would derive a policy id for a UTxO that does not
 * exist, which reads as "no schedule" further down — indistinguishable from
 * the deployment simply having no schedule.
 */
export function seedFromEnv(raw: string | undefined): SeedRef | undefined {
  const value = (raw ?? '').trim()
  if (value === '') return undefined
  const parts = value.split(':')
  if (parts.length !== 2) return undefined
  const [txHash, index] = parts
  if (!TX_HASH.test(txHash)) return undefined
  if (!/^\d+$/.test(index)) return undefined
  const outputIndex = Number(index)
  if (!Number.isSafeInteger(outputIndex)) return undefined
  return { txHash, outputIndex }
}

/**
 * The scripts of the schedule created by `createTxHash`, or `undefined` when
 * there is no schedule for it.
 */export async function resolvePaymentScripts(
  contract: PaymentContract,
  provider: IFetcher,
  createTxHash: string,
): Promise<PaymentScripts | undefined> {
  const tx = await provider.fetchTxInfo(createTxHash)
  const candidates = seedRefsFromInputs(tx.inputs ?? []).map((ref) =>
    contract.getScripts(ref),
  )
  // Some indexers do not return a transaction's inputs from `fetchTxInfo` —
  // Yaci DevKit's is one. When the inputs are there they are authoritative;
  // `VITE_PAYMENT_SEED` (`<txHash>:<index>`) is the fallback for an indexer
  // that hides them, so the console does not report "no schedule" for a
  // schedule that exists. A malformed value is ignored rather than guessed at:
  // `"abc:"` is not index 0, and `"abc:-1"` is not a UTxO.
  if (candidates.length === 0) {
    const ref = seedFromEnv(import.meta.env.VITE_PAYMENT_SEED)
    if (ref !== undefined) candidates.push(contract.getScripts(ref))
  }
  const results = await Promise.allSettled(
    candidates.map((scripts) => contract.readState(scripts)),
  )
  const found = results.findIndex(
    (result) => result.status === 'fulfilled' && result.value !== undefined,
  )
  if (found === -1) {
    const failure = results.find((result) => result.status === 'rejected')
    if (failure !== undefined && failure.status === 'rejected') {
      throw failure.reason
    }
    return undefined
  }
  return candidates[found]
}
