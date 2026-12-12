import { describe, expect, it, vi } from 'vitest'
import type { PaymentContract } from 'alquiler-cardano-off-chain'

import {
  resolvePaymentScripts,
  seedFromEnv,
  seedRefsFromInputs,
} from './paymentSchedule.ts'

// The rent schedule is found through the transaction that created it: the
// minting policy is parameterised with the seed UTxO, so the schedule's
// address can only be derived from that transaction's inputs.

describe('seedRefsFromInputs', () => {
  it('reads the inputs a Mesh provider answers with', () => {
    expect(
      seedRefsFromInputs([{ input: { txHash: 'aa', outputIndex: 2 } }]),
    ).toEqual([{ txHash: 'aa', outputIndex: 2 }])
  })

  it('reads the inputs a Blockfrost-compatible provider answers with', () => {
    expect(
      seedRefsFromInputs([{ tx_hash: 'bb', output_index: 1 }]),
    ).toEqual([{ txHash: 'bb', outputIndex: 1 }])
  })

  it('skips what it cannot read', () => {
    expect(seedRefsFromInputs([{ nothing: true }, null, 7])).toEqual([])
  })
})

describe('seedFromEnv', () => {
  const HASH = 'ab'.repeat(32)

  it('reads a well-formed seed', () => {
    expect(seedFromEnv(`${HASH}:1`)).toEqual({ txHash: HASH, outputIndex: 1 })
  })

  it('reads index zero', () => {
    expect(seedFromEnv(`${HASH}:0`)).toEqual({ txHash: HASH, outputIndex: 0 })
  })

  it('rejects a missing index rather than assuming zero', () => {
    expect(seedFromEnv(HASH)).toBeUndefined()
  })

  it('rejects an empty index', () => {
    expect(seedFromEnv(`${HASH}:`)).toBeUndefined()
  })

  it('rejects a negative index', () => {
    expect(seedFromEnv(`${HASH}:-1`)).toBeUndefined()
  })

  it('rejects a fractional index', () => {
    expect(seedFromEnv(`${HASH}:1.5`)).toBeUndefined()
  })

  it('rejects a hash that is not 32 bytes', () => {
    expect(seedFromEnv(`abcd:0`)).toBeUndefined()
  })

  it('rejects a trailing segment', () => {
    expect(seedFromEnv(`${HASH}:1:2`)).toBeUndefined()
  })

  it('rejects an empty value', () => {
    expect(seedFromEnv('')).toBeUndefined()
    expect(seedFromEnv(undefined)).toBeUndefined()
  })
})

describe('resolvePaymentScripts', () => {
  const providerWith = (inputs: unknown[]) => ({
    fetchTxInfo: vi.fn(async () => ({ inputs })),
  })

  const contractWith = (scheduleAt: number) => ({
    getScripts: vi.fn((ref: { txHash: string; outputIndex: number }) => ({
      seed: ref,
    })),
    readState: vi.fn(async (scripts: { seed: { outputIndex: number } }) =>
      scripts.seed.outputIndex === scheduleAt ? { utxo: {} } : undefined,
    ),
  })

  it('keeps the input that actually seeded the schedule', async () => {
    const scripts = await resolvePaymentScripts(
      contractWith(1) as unknown as PaymentContract,
      providerWith([
        { tx_hash: 'aa', output_index: 0 },
        { tx_hash: 'bb', output_index: 1 },
      ]) as never,
      'create-tx',
    )

    expect(scripts).toEqual({ seed: { txHash: 'bb', outputIndex: 1 } })
  })

  it('returns nothing when the deployment has no schedule', async () => {
    const scripts = await resolvePaymentScripts(
      contractWith(99) as unknown as PaymentContract,
      providerWith([{ tx_hash: 'aa', output_index: 0 }]) as never,
      'create-tx',
    )

    expect(scripts).toBeUndefined()
  })

  it('reports the failure of the provider instead of hiding it', async () => {
    await expect(
      resolvePaymentScripts(
        contractWith(0) as unknown as PaymentContract,
        {
          fetchTxInfo: vi.fn(async () => {
            throw new Error('the network is down')
          }),
        } as never,
        'create-tx',
      ),
    ).rejects.toThrow('the network is down')
  })
})
