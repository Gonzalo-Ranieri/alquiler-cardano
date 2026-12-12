import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { EscrowStateView, PaymentState } from 'alquiler-cardano-off-chain'

import LandlordRoute from './LandlordRoute.tsx'

// D1.1 — the landlord's dashboard.
//
// The index is the list of leases, so the test asserts on the leases: the
// deposit and the rent schedule, with their states.

const mocks = vi.hoisted(() => {
  const tenantAddress =
    'addr_test1qz9gpa3gc5fek7q04sp2kku4d9k3parsyu2wgpyy87zsjz8upm6aehjft43dgcwxpxp42vfvlaq9v5cg6w78gzv687hq86kugr'
  const landlordAddress =
    'addr_test1qqgrc8dcvz0jykp4xxgx3dg5quy55pr5n4xdzxqu0x6hp4x9e6h6rgu5zatqu2rarnu34dwdejnwt34tjrv8q7ml6akqg0dtyf'

  // The tenant's key hash: the signature a release is still missing.
  const tenantKeyHash =
    '8a80f628c5139b780fac02ab5b95696d10f4702714e404843f850908'

  const built = {
    txHash: 'e'.repeat(64),
    partialTx: 'deadbeef',
    sign: vi.fn(),
    missing: [{ keyHash: tenantKeyHash, roles: [] }],
  }
  built.sign.mockResolvedValue(built)

  const paymentState: PaymentState = {
    tenant: tenantAddress,
    landlord: landlordAddress,
    asset: { policyId: '', assetName: '' },
    amount: 50_000_000n,
    period: 2_592_000_000,
    nextDue: 1_800_000_000_000,
    payments: [
      {
        index: 0,
        due: 1_700_000_000_000,
        paidAt: 1_700_000_060_000,
        amount: 50_000_000n,
      },
    ],
    arrears: false,
    inArrears: false,
    utxo: {
      input: { txHash: 'aa'.repeat(32), outputIndex: 0 },
      output: { address: 'addr_test1payment', amount: [] },
    },
  }

  const escrowState: EscrowStateView = {
    depositAmount: 100_000_000n,
    landlord: landlordAddress,
    tenant: tenantAddress,
    deadline: 1_900_000_000_000n,
    state: 'in_dispute',
    utxo: {
      input: { txHash: 'bb'.repeat(32), outputIndex: 0 },
      output: { address: 'addr_test1escrow', amount: [] },
    },
  }

  return {
    tenantAddress,
    landlordAddress,
    built,
    paymentState,
    escrowState,
    walletState: {
      connected: true,
      wallet: { id: 'fake-wallet' },
      address: landlordAddress,
    },
    connection: {
      provider: {
        fetchTxInfo: vi.fn(async () => ({
          inputs: [{ tx_hash: 'dd'.repeat(32), output_index: 0 }],
        })),
      },
      network: 'preprod',
    },
    escrowContract: {
      readEscrowState: vi.fn(
        async (): Promise<EscrowStateView | undefined> => escrowState,
      ),
      release: vi.fn(async () => built),
      refund: vi.fn(async () => built),
      startDispute: vi.fn(async () => built),
      resolveDispute: vi.fn(async () => built),
    },
    paymentContract: {
      getScripts: vi.fn(() => ({
        scheduleScript: '00',
        policyId: 'policy',
        paymentScript: '00',
        paymentAddress: 'addr_test1payment',
        threadUnit: 'unit',
        threadNameHex: 'hex',
      })),
      readState: vi.fn(
        async (): Promise<PaymentState | undefined> => paymentState,
      ),
    },
  }
})

vi.mock('@meshsdk/react', () => ({
  useWallet: () => mocks.walletState,
  CardanoWallet: () => null,
}))

vi.mock('../lib/chain.ts', () => ({
  tryCreateChainConnection: async () => ({ connection: mocks.connection }),
  isLocalDevnet: () => false,
}))

vi.mock('../lib/contracts.ts', () => ({
  createEscrowContract: () => mocks.escrowContract,
  createPaymentContract: () => mocks.paymentContract,
}))

describe('LandlordRoute', () => {
  it('lists the leases as the index, with their states', async () => {
    render(<LandlordRoute />)

    expect(await screen.findByText('Security deposit')).toBeTruthy()
    expect(await screen.findByText('Rent schedule')).toBeTruthy()
    // The escrow is in dispute, the rent is up to date — both spelled out.
    expect(await screen.findByText('In dispute')).toBeTruthy()
    expect(await screen.findByText('Up to date')).toBeTruthy()
    // The amount is split into a value and a unit for typography, so match
    // the element's full text rather than its direct text nodes.
    expect(
      await screen.findByText(
        (_content, element) =>
          element?.classList.contains('amount') === true &&
          element.textContent?.trim() === '100 ADA',
      ),
    ).toBeTruthy()
  })

  it('reads the rent history of every lease', async () => {
    render(<LandlordRoute />)

    const rows = await waitFor(() =>
      screen
        .getAllByRole('row')
        .filter((row) => row.querySelectorAll('td').length === 4),
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.textContent).toContain('50 ADA')
  })

  it('says so when there is no lease yet', async () => {
    mocks.escrowContract.readEscrowState.mockResolvedValueOnce(undefined)
    mocks.paymentContract.readState.mockResolvedValueOnce(undefined)
    render(<LandlordRoute />)

    expect(await screen.findByText('No leases yet')).toBeTruthy()
  })

  it('shows the chain\'s failure instead of crashing', async () => {
    mocks.escrowContract.readEscrowState.mockRejectedValueOnce(
      new Error('the network is down'),
    )
    render(<LandlordRoute />)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('the network is down')
  })

  it('warns when the connected wallet is not the landlord', async () => {
    mocks.walletState.address = mocks.tenantAddress
    render(<LandlordRoute />)

    expect(
      await screen.findByText(/This wallet is not the landlord of these leases/),
    ).toBeTruthy()
  })

  it('builds the transaction an action needs and exports it to co-sign', async () => {
    mocks.escrowContract.readEscrowState.mockResolvedValueOnce({
      ...mocks.escrowState,
      state: 'active',
    })
    render(<LandlordRoute />)

    const button = await screen.findByRole('button', {
      name: 'Release to landlord',
    })
    fireEvent.click(button)

    await waitFor(() =>
      expect(mocks.escrowContract.release).toHaveBeenCalled(),
    )
    expect(mocks.built.sign).toHaveBeenCalled()
    // The CBOR the other party signs, and who still has to sign it.
    expect(await screen.findByText('deadbeef')).toBeTruthy()
    expect(
      screen.getByText('the tenant', { selector: '.signer-chip' }),
    ).toBeTruthy()
  })
})
