import { useEffect, useMemo, useState } from 'react'
import { useWallet } from '@meshsdk/react'
import type { TxWallet } from '@meshsdk/core'
import type { PaymentState } from 'alquiler-cardano-off-chain'
import type { ReactNode } from 'react'

import EmptyState from '../components/EmptyState.tsx'
import ErrorSummary from '../components/ErrorSummary.tsx'
import EscrowActions from '../components/EscrowActions.tsx'
import LoadingState from '../components/LoadingState.tsx'
import StatusBadge, { type BadgeTone } from '../components/StatusBadge.tsx'
import WalletConnect from '../components/WalletConnect.tsx'
import { tryCreateChainConnection } from '../lib/chain.ts'
import { DEPLOYMENT } from '../lib/deployment.ts'
import {
  formatAda,
  formatDateTime,
  formatPeriod,
  formatRentAmount,
  isSamePaymentKey,
  shortAddress,
} from '../lib/format.ts'
import { useLeaseData } from '../lib/useLeaseData.ts'
import {
  offChainSmokeTest,
  type OffChainSmokeTestResult,
} from '../lib/offChainSmokeTest.ts'

// D1.1 — the landlord's dashboard.
//
// The index is the list of leases: every escrow and every rent schedule that
// names this landlord, with the state the protocol gives it. Each lease is
// read in place — what is locked, what is owed, what is overdue.
//
// Read-only in this ticket: releasing, refunding and disputing the deposit
// need a second signature, so they are not buttons here (D1.2).

type Lease = {
  id: string
  title: string
  state: string
  tone: BadgeTone
  facts: { label: string; value: ReactNode }[]
  body?: ReactNode
  actions?: ReactNode
}

const ESCROW_TONES: Record<string, BadgeTone> = {
  active: 'ok',
  in_dispute: 'warn',
  released: 'neutral',
  refunded: 'neutral',
}

export default function LandlordRoute() {
  const { connected, wallet, address } = useWallet()
  const [connection] = useState(() => tryCreateChainConnection())
  const connectedWallet = connected
    ? (wallet as TxWallet | undefined)
    : undefined
  const lease = useLeaseData(
    connection.connection,
    connectedWallet,
    address,
    connection.error,
  )
  const [smokeTest, setSmokeTest] = useState<OffChainSmokeTestResult | null>(
    null,
  )

  // Proves the "alquiler-cardano-off-chain" import path resolves in a browser
  // bundle — see src/lib/offChainSmokeTest.ts.
  useEffect(() => {
    setSmokeTest(offChainSmokeTest())
  }, [])

  const leases = useMemo<Lease[]>(() => {
    const data = lease.data
    if (data === undefined) return []
    const found: Lease[] = []

    if (data.escrow !== undefined) {
      found.push({
        id: 'escrow',
        title: 'Security deposit',
        state: data.escrow.state.replace('_', ' '),
        tone: ESCROW_TONES[data.escrow.state] ?? 'neutral',
        facts: [
          { label: 'Amount', value: formatAda(data.escrow.depositAmount) },
          {
            label: 'Lease deadline',
            value: formatDateTime(Number(data.escrow.deadline)),
          },
          {
            label: 'Tenant',
            value: shortAddress(data.escrow.tenant),
          },
        ],
        actions: (
          <EscrowActions
            escrow={data.escrow}
            connection={connection.connection}
            wallet={connectedWallet}
            address={address}
          />
        ),
      })
    }

    if (data.payment !== undefined) {
      const payment = data.payment
      found.push({
        id: 'payment',
        title: 'Rent schedule',
        state: payment.inArrears ? 'In arrears' : 'Up to date',
        tone: payment.inArrears ? 'danger' : 'ok',
        facts: [
          {
            label: 'Amount per period',
            value: formatRentAmount(payment.asset, payment.amount),
          },
          { label: 'Period', value: formatPeriod(payment.period) },
          { label: 'Next due', value: formatDateTime(payment.nextDue) },
          {
            label: 'Tenant',
            value: shortAddress(payment.tenant),
          },
          {
            label: 'Receipts',
            value: `${payment.payments.length}`,
          },
        ],
        body: <PaymentHistoryTable payment={payment} />,
      })
    }

    return found
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lease.data, connection.connection, connectedWallet, address])

  const isLandlord =
    lease.data !== undefined &&
    (isSamePaymentKey(address, lease.data.escrow?.landlord) ||
      isSamePaymentKey(address, lease.data.payment?.landlord))

  return (
    <div className="page">
      <header className="page__header">
        <div>
          <h2 className="page__title">Landlord</h2>
          <p className="page__subtitle">
            Every lease that names you, with its state on chain.
          </p>
        </div>
        <WalletConnect />
      </header>

      {lease.status === 'loading' && (
        <LoadingState label="Reading your leases from the chain…" />
      )}

      {lease.status === 'error' && (
        <ErrorSummary
          title="The leases could not be read"
          message={lease.error ?? 'Unknown error'}
          onRetry={lease.reload}
        >
          <p>
            Check that <code>VITE_DEMETER_API_KEY</code> is set in{' '}
            <code>frontend/.env.local</code> and that the network answers.
          </p>
        </ErrorSummary>
      )}

      {lease.status === 'ready' && (
        <>
          {lease.data?.paymentError !== undefined && (
            <ErrorSummary
              title="The rent schedule could not be read"
              message={lease.data.paymentError}
              onRetry={lease.reload}
            />
          )}

          {connected && !isLandlord && (
            <p className="notice notice--warn" role="status">
              This wallet is not the landlord of these leases — the view is
              read-only for it.
            </p>
          )}

          <section className="panel" aria-labelledby="leases-heading">
            <div className="panel__head">
              <h3 className="panel__title" id="leases-heading">
                Leases
              </h3>
              <span className="counter">{leases.length}</span>
            </div>

            {leases.length === 0 ? (
              <EmptyState
                title="No leases yet"
                hint="No escrow and no rent schedule name this deployment's landlord."
              />
            ) : (
              <ul className="lease-list">
                {leases.map((item) => (
                  <li className="lease" key={item.id}>
                    <div className="lease__head">
                      <h4 className="lease__title">{item.title}</h4>
                      <StatusBadge tone={item.tone}>{item.state}</StatusBadge>
                    </div>
                    <dl className="facts">
                      {item.facts.map((fact) => (
                        <div className="facts__item" key={fact.label}>
                          <dt>{fact.label}</dt>
                          <dd>{fact.value}</dd>
                        </div>
                      ))}
                    </dl>
                    {item.body}
                    {item.actions}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      <footer className="page__footer">
        <p>
          Deposit escrow: <code>{DEPLOYMENT.escrow.address}</code>
        </p>
        <p>
          Payment protocol: <code>{DEPLOYMENT.payment.address}</code>
        </p>
        {smokeTest !== null && (
          <p>
            off-chain package resolved in the browser bundle (
            <code>{smokeTest.depositEscrowContractName}</code>,{' '}
            <code>{smokeTest.paymentContractName}</code>).
          </p>
        )}
      </footer>
    </div>
  )
}

/** The rent receipts, oldest first — the same history the tenant sees. */
function PaymentHistoryTable({ payment }: { payment: PaymentState }) {
  if (payment.payments.length === 0) {
    return (
      <EmptyState
        title="No payments recorded yet"
        hint="The first payment will show up here, and every later one is appended."
      />
    )
  }
  return (
    <div className="table-wrap">
      <table className="data-table">
        <caption className="visually-hidden">Rent payments, oldest first</caption>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Due</th>
            <th scope="col">Paid</th>
            <th scope="col">Amount</th>
          </tr>
        </thead>
        <tbody>
          {payment.payments.map((receipt) => (
            <tr key={receipt.index}>
              <td>{receipt.index + 1}</td>
              <td>{formatDateTime(receipt.due)}</td>
              <td>{formatDateTime(receipt.paidAt)}</td>
              <td>{formatRentAmount(payment.asset, receipt.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
