import { useMemo, useState } from 'react'
import { useWallet } from '@meshsdk/react'
import type { TxWallet } from '@meshsdk/core'
import type { PaymentState } from 'alquiler-cardano-off-chain'
import type { ReactNode } from 'react'

import Amount from '../components/Amount.tsx'
import EmptyState from '../components/EmptyState.tsx'
import ErrorSummary from '../components/ErrorSummary.tsx'
import EscrowActions from '../components/EscrowActions.tsx'
import InfoHint from '../components/InfoHint.tsx'
import LoadingState from '../components/LoadingState.tsx'
import Notice from '../components/Notice.tsx'
import PageHeader from '../components/PageHeader.tsx'
import RoleChip from '../components/RoleChip.tsx'
import StatusBadge, { type BadgeTone } from '../components/StatusBadge.tsx'
import {
  ChevronDownIcon,
  ExternalIcon,
  ReceiptIcon,
  ShieldIcon,
} from '../components/icons.tsx'
import { isLocalDevnet, tryCreateChainConnection } from '../lib/chain.ts'
import { CREATE_TX_HASHES, DEPLOYMENT } from '../lib/deployment.ts'
import {
  ESCROW_STATE_HINTS,
  ESCROW_STATE_LABELS,
  isSettled,
  type GlossaryKey,
} from '../lib/glossary.ts'
import {
  formatAda,
  formatDateTime,
  formatPeriod,
  formatRentAmount,
  isSamePaymentKey,
  shortAddress,
} from '../lib/format.ts'
import { useLeaseData } from '../lib/useLeaseData.ts'
import { offChainSmokeTest } from '../lib/offChainSmokeTest.ts'

// D1.1 — the landlord's dashboard.
//
// The index is the list of leases: every escrow and every rent schedule that
// names this landlord, with the state the protocol gives it. Each lease is
// read in place — what is locked, what is owed, what is overdue.
//
// Releasing, refunding and disputing the deposit need a second signature, so
// they are built here and exported (D1.2), not submitted by one click.

type Lease = {
  id: string
  kind: 'escrow' | 'payment'
  title: string
  meta: string
  state: string
  stateHint: GlossaryKey | undefined
  tone: BadgeTone
  amountLabel: string
  amount: string
  facts: { label: string; value: ReactNode; hint?: GlossaryKey }[]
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
    const connectedWallet = connected
    ? (wallet as TxWallet | undefined)
    : undefined
  const lease = useLeaseData(
    tryCreateChainConnection,
    connectedWallet,
    address,
  )
  // Proves the "alquiler-cardano-off-chain" import path resolves in a browser
  // bundle — see src/lib/offChainSmokeTest.ts.
  const [smokeTest] = useState(() => offChainSmokeTest())

  const leases = useMemo<Lease[]>(() => {
    const data = lease.data
    if (data === undefined) return []
    const found: Lease[] = []

    if (data.escrow !== undefined) {
      found.push({
        id: 'escrow',
        kind: 'escrow',
        title: 'Security deposit',
        meta: 'Locked by a contract, not a person',
        state: ESCROW_STATE_LABELS[data.escrow.state],
        stateHint: ESCROW_STATE_HINTS[data.escrow.state],
        tone: ESCROW_TONES[data.escrow.state] ?? 'neutral',
        amountLabel: isSettled(data.escrow.state)
          ? 'Deposit amount'
          : 'Locked amount',
        amount: formatAda(data.escrow.depositAmount),
        facts: [
          {
            label: 'Lease deadline',
            value: formatDateTime(Number(data.escrow.deadline)),
            hint: 'deadline',
          },
          {
            label: 'Tenant',
            value: shortAddress(data.escrow.tenant),
          },
          {
            label: 'Arbiter',
            value: shortAddress(DEPLOYMENT.arbiterKeyHash),
            hint: 'arbiter',
          },
        ],
        actions: (
          <EscrowActions
            escrow={data.escrow}
            connect={tryCreateChainConnection}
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
        kind: 'payment',
        title: 'Rent schedule',
        meta: 'Permanent receipts, oldest first',
        state: payment.inArrears ? 'In arrears' : 'Up to date',
        stateHint: payment.inArrears ? 'inArrears' : undefined,
        tone: payment.inArrears ? 'danger' : 'ok',
        amountLabel: 'Rent per period',
        amount: formatRentAmount(payment.asset, payment.amount),
        facts: [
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
  }, [lease.data, connectedWallet, address])

  const isLandlord =
    lease.data !== undefined &&
    (isSamePaymentKey(address, lease.data.escrow?.landlord) ||
      isSamePaymentKey(address, lease.data.payment?.landlord))

  const receipts = lease.data?.payment?.payments.length ?? 0
  const disputes = lease.data?.escrow?.state === 'in_dispute' ? 1 : 0

  const roleTone =
    !connected
      ? 'offline'
      : lease.status !== 'ready'
        ? 'pending'
        : leases.length === 0
          ? 'pending'
          : isLandlord
            ? 'signing'
            : 'observer'

  const roleLabel = !connected
    ? 'Wallet not connected'
    : lease.status !== 'ready'
      ? 'Reading from Cardano…'
      : leases.length === 0
        ? 'Connected — no leases'
        : isLandlord
          ? 'Landlord wallet connected'
          : 'Read-only — not the landlord wallet'

  return (
    <div className="page">
      <PageHeader
        eyebrow="Landlord console"
        title="Leases & settlement"
        lede="The deposit and the rent schedule that name you, read live from Cardano. Moving the deposit means collecting the signatures its rules require — this page builds the transaction and exports it for the other signer."
        aside={<RoleChip tone={roleTone}>{roleLabel}</RoleChip>}
      />

      {lease.status === 'loading' && (
        <LoadingState label="Reading your leases from Cardano…" />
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

          {connected && leases.length > 0 && !isLandlord && (
            <Notice tone="warn">
              This wallet is not the landlord of these leases, so the page is
              read-only for it.
            </Notice>
          )}

          {!connected && (
            <Notice tone="info">
              Connect a wallet to build a settlement transaction. Reading the
              leases needs no wallet.
            </Notice>
          )}

          {leases.length > 0 && (
            <div className="stat-strip" aria-label="Portfolio summary">
              <div className="stat">
                <span className="stat__label">Leases</span>
                <span className="stat__value">{leases.length}</span>
                <span className="stat__meta">deposit + rent</span>
              </div>
              <div className="stat">
                <span className="stat__label">Receipts</span>
                <span className="stat__value">{receipts}</span>
                <span className="stat__meta">permanent records</span>
              </div>
              <div className="stat">
                <span className="stat__label">Disputes</span>
                <span
                  className={
                    disputes > 0 ? 'stat__value is-warn' : 'stat__value'
                  }
                >
                  {disputes}
                </span>
                <span className="stat__meta">two signatures to settle</span>
              </div>
            </div>
          )}

          <section className="lease-section" aria-labelledby="leases-heading">
            <div className="section-head">
              <div>
                <p className="section-head__eyebrow">On Cardano</p>
                <h2 className="section-head__title" id="leases-heading">
                  Leases
                </h2>
              </div>
              <span className="chip">
                {leases.length} {leases.length === 1 ? 'record' : 'records'}
              </span>
            </div>

            {leases.length === 0 ? (
              <EmptyState
                title="No leases yet"
                hint="No escrow and no rent schedule name this deployment's landlord."
              />
            ) : (
              <ul className="lease-list">
                {leases.map((item, index) => (
                  <li
                    className="lease-card"
                    key={item.id}
                    style={{ animationDelay: `${index * 60}ms` }}
                  >
                    <div className="lease-card__head">
                      <div className="lease-card__identity">
                        <span
                          className={
                            item.kind === 'escrow'
                              ? 'tile tile--violet'
                              : 'tile tile--gold'
                          }
                          aria-hidden="true"
                        >
                          {item.kind === 'escrow' ? (
                            <ShieldIcon />
                          ) : (
                            <ReceiptIcon />
                          )}
                        </span>
                        <div>
                          <h3 className="lease-card__title">{item.title}</h3>
                          <p className="lease-card__meta">{item.meta}</p>
                        </div>
                      </div>
                      <span className="badge-with-hint">
                        <StatusBadge tone={item.tone}>
                          {item.state}
                        </StatusBadge>
                        {item.stateHint !== undefined && (
                          <InfoHint term={item.stateHint} align="end" />
                        )}
                      </span>
                    </div>

                    <div className="lease-card__summary">
                      <div className="lease-card__amount">
                        <span className="label">{item.amountLabel}</span>
                        <Amount label={item.amount} size="lg" />
                      </div>
                      <dl className="fact-grid">
                        {item.facts.map((fact) => (
                          <div className="fact-grid__item" key={fact.label}>
                            <dt>
                              {fact.label}
                              {fact.hint !== undefined && (
                                <InfoHint term={fact.hint} align="start" />
                              )}
                            </dt>
                            <dd>{fact.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>

                    {item.body}
                    {item.actions}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <details className="details">
            <summary className="details__summary">
              <span>Deployment details</span>
              <ChevronDownIcon className="details__chevron" />
            </summary>
            <div className="details__body">
              <dl className="kv">
                <div>
                  <dt>Network</dt>
                  <dd className="mono">{DEPLOYMENT.network}</dd>
                </div>
                <div>
                  <dt>
                    Deposit contract
                    <InfoHint term="contract" align="start" />
                  </dt>
                  <dd>
                    <code>{DEPLOYMENT.escrow.address}</code>
                  </dd>
                </div>
                <div>
                  <dt>Deposit opened in</dt>
                  <dd>
                    {isLocalDevnet() ? (
                      // A local devnet's transactions are not on any explorer.
                      <code>{CREATE_TX_HASHES.escrow.slice(0, 20)}…</code>
                    ) : (
                      <a
                        href={`https://${DEPLOYMENT.network}.cardanoscan.io/tx/${CREATE_TX_HASHES.escrow}`}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="View the transaction that opened the deposit in Cardanoscan"
                      >
                        {CREATE_TX_HASHES.escrow.slice(0, 20)}…
                        <ExternalIcon size={13} />
                      </a>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Rent schedule contract</dt>
                  <dd>
                    <code>{DEPLOYMENT.payment.address}</code>
                  </dd>
                </div>
                <div>
                  <dt>Off-chain package</dt>
                  <dd className="mono">
                    {smokeTest.depositEscrowContractName} ·{' '}
                    {smokeTest.paymentContractName}
                  </dd>
                </div>
              </dl>
            </div>
          </details>
        </>
      )}
    </div>
  )
}

/** The rent receipts, oldest first — the same history the tenant sees. */
function PaymentHistoryTable({ payment }: { payment: PaymentState }) {
  if (payment.payments.length === 0) {
    return (
      <EmptyState
        title="No payments recorded yet"
        hint="The first payment will appear here. Once written, a receipt cannot be edited or removed."
        icon={<ReceiptIcon />}
      />
    )
  }
  return (
    <div className="table-block">
      <div className="table-block__head">
        <div className="title-with-hint">
          <h4 className="section-head__title">Receipts</h4>
          <InfoHint term="appendOnly" />
        </div>
        <span className="chip">
          {payment.payments.length}{' '}
          {payment.payments.length === 1 ? 'receipt' : 'receipts'}
        </span>
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <caption className="visually-hidden">
            Rent payments, oldest first
          </caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Due</th>
              <th scope="col">Paid</th>
              <th scope="col" className="num">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {payment.payments.map((receipt, index) => (
              <tr
                key={receipt.index}
                style={{ animationDelay: `${index * 40}ms` }}
              >
                <td className="row-index">
                  {String(receipt.index + 1).padStart(2, '0')}
                </td>
                <td>{formatDateTime(receipt.due)}</td>
                <td>{formatDateTime(receipt.paidAt)}</td>
                <td className="num amount-cell">
                  {formatRentAmount(payment.asset, receipt.amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
