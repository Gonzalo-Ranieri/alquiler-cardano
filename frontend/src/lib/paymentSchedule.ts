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

/**
 * The scripts of the schedule created by `createTxHash`, or `undefined` when
 * there is no schedule for it.
 */
export async function resolvePaymentScripts(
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
  // schedule that exists.
  if (candidates.length === 0) {
    const configured = (import.meta.env.VITE_PAYMENT_SEED ?? '').trim()
    const [txHash, index] = configured.split(':')
    const outputIndex = Number(index)
    if (txHash && configured !== '' && Number.isInteger(outputIndex)) {
      candidates.push(contract.getScripts({ txHash, outputIndex }))
    }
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
