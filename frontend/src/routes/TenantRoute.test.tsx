import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EscrowStateView, PaymentState } from 'alquiler-cardano-off-chain'

import TenantRoute from './TenantRoute.tsx'

// D2.1 / D2.2 — the tenant's screen.
//
// The chain is faked at its two seams: the provider (what the browser reads)
// and the contracts (what the off-chain package builds). Everything between —
// the index, the role check, the states — is the real view.

const mocks = vi.hoisted(() => {
  const tenantAddress =
    'addr_test1qz9gpa3gc5fek7q04sp2kku4d9k3parsyu2wgpyy87zsjz8upm6aehjft43dgcwxpxp42vfvlaq9v5cg6w78gzv687hq86kugr'
  const landlordAddress =
    'addr_test1qqgrc8dcvz0jykp4xxgx3dg5quy55pr5n4xdzxqu0x6hp4x9e6h6rgu5zatqu2rarnu34dwdejnwt34tjrv8q7ml6akqg0dtyf'

  const built = {
    txHash: 'c'.repeat(64),
    sign: vi.fn(),
    submit: vi.fn(),
  }
  built.sign.mockResolvedValue(built)
  built.submit.mockResolvedValue(built)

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
      {
        index: 1,
        due: 1_800_000_000_000,
        paidAt: 1_800_000_120_000,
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
    state: 'active',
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
      address: tenantAddress,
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
    },
    paymentContract: {
      getScripts: vi.fn((ref: { txHash: string; outputIndex: number }) => ({
        scheduleScript: '00',
        policyId: 'policy',
        paymentScript: '00',
        paymentAddress: 'addr_test1payment',
        threadUnit: 'unit',
        threadNameHex: 'hex',
        seed: ref,
      })),
      readState: vi.fn(
        async (): Promise<PaymentState | undefined> => paymentState,
      ),
      registerPayment: vi.fn(async () => built),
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

describe('TenantRoute', () => {
  beforeEach(() => {
    // The wallet state is shared by the suite: every test starts as the
    // tenant, and the tests that need another role change it themselves.
    mocks.walletState.address = mocks.tenantAddress
    mocks.built.sign.mockClear()
    mocks.built.submit.mockClear()
    mocks.paymentContract.registerPayment.mockClear()
  })

  it('lists the payment history as the index, one row per receipt', async () => {
    render(<TenantRoute />)

    const rows = await waitFor(() =>
      screen.getAllByRole('row').filter((row) => row.querySelectorAll('td').length === 4),
    )
    expect(rows).toHaveLength(2)
    expect(rows[0]?.textContent).toContain('2023-11-14')
    expect(rows[1]?.textContent).toContain('50 ADA')
  })

  it('shows the deposit state next to the rent', async () => {
    render(<TenantRoute />)

    expect(await screen.findByText('Security deposit')).toBeTruthy()
    expect(
      await screen.findByText('Locked', { selector: '.status-badge' }),
    ).toBeTruthy()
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

  it('refuses to pay from a wallet that is not the tenant', async () => {
    mocks.walletState.address = mocks.landlordAddress
    render(<TenantRoute />)

    expect(
      await screen.findByText(/This wallet is not the tenant/),
    ).toBeTruthy()
    const button = screen.getByRole('button', { name: /Pay/ })
    expect((button as HTMLButtonElement).disabled).toBe(true)
  })

  it('says so when there is no schedule yet', async () => {
    mocks.paymentContract.readState.mockResolvedValueOnce(undefined)
    render(<TenantRoute />)

    expect(await screen.findByText('No rent schedule yet')).toBeTruthy()
  })

  it("shows the chain's failure instead of crashing", async () => {
    mocks.escrowContract.readEscrowState.mockRejectedValueOnce(
      new Error('the network is down'),
    )
    render(<TenantRoute />)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('the network is down')
  })

  it('pays an installment with the connected wallet', async () => {
    render(<TenantRoute />)

    const button = await screen.findByRole('button', { name: /Pay 50 ADA/ })
    expect((button as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(button)

    await waitFor(() => expect(mocks.built.submit).toHaveBeenCalled())
    expect(mocks.paymentContract.registerPayment).toHaveBeenCalled()
    expect(mocks.built.sign).toHaveBeenCalled()
    expect(await screen.findByText(/Payment submitted/)).toBeTruthy()
  })

  it('explains a term on keyboard focus and closes on Escape', async () => {
    render(<TenantRoute />)

    // The trigger is icon-only, so its accessible name carries the question.
    const trigger = await screen.findByRole('button', {
      name: /What does append-only history mean\?/,
    })
    act(() => trigger.focus())

    const tooltip = await screen.findByRole('tooltip')
    expect(tooltip.textContent).toContain('cannot be changed or removed')
    expect(trigger.getAttribute('aria-describedby')).toBe(tooltip.id)

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  })
})
