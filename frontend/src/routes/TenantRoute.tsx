import { useCallback, useState } from 'react'
import { useWallet } from '@meshsdk/react'
import type { TxWallet } from '@meshsdk/core'
import type {
  EscrowStateView,
  PaymentAsset,
  PaymentScripts,
  PaymentState,
} from 'alquiler-cardano-off-chain'

import Amount from '../components/Amount.tsx'
import EmptyState from '../components/EmptyState.tsx'
import ErrorSummary from '../components/ErrorSummary.tsx'
import InfoHint from '../components/InfoHint.tsx'
import LoadingState from '../components/LoadingState.tsx'
import Notice from '../components/Notice.tsx'
import PageHeader from '../components/PageHeader.tsx'
import RoleChip from '../components/RoleChip.tsx'
import StatusBadge, { type BadgeTone } from '../components/StatusBadge.tsx'
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  ExternalIcon,
  FlagIcon,
  RefundIcon,
  ShieldIcon,
  ReceiptIcon,
} from '../components/icons.tsx'
import { isLocalDevnet, tryCreateChainConnection } from '../lib/chain.ts'
import { createPaymentContract } from '../lib/contracts.ts'
import { CREATE_TX_HASHES, DEPLOYMENT } from '../lib/deployment.ts'
import { describeTxError } from '../lib/errors.ts'
import {
  ESCROW_STATE_HINTS,
  ESCROW_STATE_LABELS,
  isSettled,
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

// D2.1 / D2.2 — the tenant's screen.
//
// The index is the payment history: the append-only list of receipts the
// schedule carries, one row per payment. The one write the protocol allows a
// browser to do end to end is paying an installment — a single signature,
// signed and submitted by the connected wallet.
//
// The deposit's state sits next to it (D2.2): what is locked, until when, and
// whether it is still under the two parties' control.

type PayPhase =
  | 'idle'
  | 'building'
  | 'signing'
  | 'submitting'
  | 'done'
  | 'error'

const ESCROW_TONES: Record<EscrowStateView['state'], BadgeTone> = {
  active: 'ok',
  in_dispute: 'warn',
  released: 'neutral',
  refunded: 'neutral',
}

export default function TenantRoute() {
  const { connected, wallet, address } = useWallet()
    const connectedWallet = connected
    ? (wallet as TxWallet | undefined)
    : undefined
  const lease = useLeaseData(
    tryCreateChainConnection,
    connectedWallet,
    address,
  )
  const [pay, setPay] = useState<{
    phase: PayPhase
    txHash?: string
    error?: string
  }>({ phase: 'idle' })

  const payment: PaymentState | undefined = lease.data?.payment
  const scripts: PaymentScripts | undefined = lease.data?.scripts
  const escrow: EscrowStateView | undefined = lease.data?.escrow

  // The wallet has to be the tenant named on the schedule: only that key can
  // authorise a payment (see spec/payment.md, "Tenant authorisation").
  const isTenant =
    connectedWallet !== undefined &&
    payment !== undefined &&
    isSamePaymentKey(address, payment.tenant)

  const canPay =
    connectedWallet !== undefined &&
    isTenant &&
    payment !== undefined &&
    scripts !== undefined &&
    pay.phase === 'idle'

  const payInstallment = useCallback(async () => {
    if (
      connectedWallet === undefined ||
      payment === undefined ||
      scripts === undefined
    ) {
      return
    }
    setPay({ phase: 'building' })
    try {
      const { connection } = await tryCreateChainConnection()
      if (connection === undefined) {
        throw new Error('The frontend is not configured to reach the chain')
      }
      const contract = createPaymentContract(connection, connectedWallet)
      const built = await contract.registerPayment(payment.utxo, scripts)
      setPay({ phase: 'signing' })
      await built.sign()
      setPay({ phase: 'submitting' })
      await built.submit()
      setPay({ phase: 'done', txHash: built.txHash })
      lease.reload()
    } catch (error) {
      setPay({ phase: 'error', error: describeTxError(error) })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectedWallet, payment, scripts])

  const roleTone =
    !connected
      ? 'offline'
      : lease.status !== 'ready'
        ? 'pending'
        : payment === undefined
          ? 'pending'
          : isTenant
            ? 'signing'
            : 'observer'

  const roleLabel = !connected
    ? 'Wallet not connected'
    : lease.status !== 'ready'
      ? 'Reading from Cardano…'
      : payment === undefined
        ? 'Connected — no rent schedule'
        : isTenant
          ? 'Tenant wallet connected'
          : 'Read-only — not the tenant wallet'

  return (
    <div className="page">
      <PageHeader
        eyebrow="Tenant console"
        title="Rent & deposit"
        lede="Pay rent with one signature. The deposit is locked in a contract — not held by the landlord — and moves only when the contract's rules are met."
        aside={<RoleChip tone={roleTone}>{roleLabel}</RoleChip>}
      />

      {lease.status === 'loading' && (
        <LoadingState label="Reading the lease from Cardano…" />
      )}

      {lease.status === 'error' && (
        <ErrorSummary
          title="The lease could not be read"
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
        <div className="workspace">
          <section className="card card--rent" aria-labelledby="rent-heading">
            <div className="card__head">
              <div className="card__identity">
                <span className="tile tile--gold" aria-hidden="true">
                  <ReceiptIcon />
                </span>
                <div>
                  <h2 className="card__title" id="rent-heading">
                    Rent schedule
                  </h2>
                  <p className="card__meta">
                    Live from Cardano · {DEPLOYMENT.network}
                    <InfoHint term="preprod" />
                  </p>
                </div>
              </div>
              {payment !== undefined && (
                <span className="badge-with-hint">
                  <StatusBadge tone={payment.inArrears ? 'danger' : 'ok'}>
                    {payment.inArrears ? 'In arrears' : 'Up to date'}
                  </StatusBadge>
                  {payment.inArrears && (
                    <InfoHint term="inArrears" align="end" />
                  )}
                </span>
              )}
            </div>

            {payment === undefined ? (
              <EmptyState
                title="No rent schedule yet"
                hint={`The deployment's schedule transaction (${CREATE_TX_HASHES.payment.slice(0, 12)}…) has not produced a schedule on this network.`}
              />
            ) : (
              <>
                <div className="pay-hero">
                  <div className="pay-hero__main">
                    <p className="label">Next rent payment</p>
                    <Amount
                      label={formatRentAmount(payment.asset, payment.amount)}
                      size="xl"
                      className="pay-hero__amount"
                    />
                    <p className="pay-hero__period">
                      Rent is due every {formatPeriod(payment.period)}.
                    </p>
                  </div>
                  <dl className="meta-list">
                    <div className="meta-list__item">
                      <dt>Payment due</dt>
                      <dd>{formatDateTime(payment.nextDue)}</dd>
                    </div>
                    <div className="meta-list__item">
                      <dt>Landlord</dt>
                      <dd className="mono" title={payment.landlord}>
                        {shortAddress(payment.landlord)}
                      </dd>
                    </div>
                    <div className="meta-list__item">
                      <dt>Receipts</dt>
                      <dd>{payment.payments.length}</dd>
                    </div>
                  </dl>
                </div>

                {connected && !isTenant && (
                  <Notice tone="warn">
                    This wallet is not the tenant. Only the tenant named on the
                    schedule can pay it — connect the tenant wallet{' '}
                    {shortAddress(DEPLOYMENT.wallets.tenant)}.
                  </Notice>
                )}

                {!connected && (
                  <Notice tone="info">
                    Connect a wallet to pay rent.
                  </Notice>
                )}

                <div className="pay-hero__cta">
                  <button
                    type="button"
                    className="btn btn--primary btn--large"
                    onClick={payInstallment}
                    disabled={!canPay}
                  >
                    <span>{payLabel(pay.phase, payment.asset, payment.amount)}</span>
                    <ArrowRightIcon />
                  </button>
                  <p className="fine-print">
                    Your wallet signs the payment and sends it straight to
                    Cardano. No intermediary holds the money.
                  </p>
                </div>

                {pay.phase === 'error' && (
                  <ErrorSummary
                    title="The payment was not submitted"
                    message={pay.error ?? 'Unknown error'}
                    autoFocus
                  >
                    <p>
                      Nothing was sent to the chain. Check the wallet that is
                      connected and try again.
                    </p>
                  </ErrorSummary>
                )}

                {pay.phase === 'done' && (
                  <Notice tone="ok">
                    Payment submitted.{' '}
                    {pay.txHash !== undefined && (
                      <>
                        Transaction{' '}
                        <a
                          href={`https://${DEPLOYMENT.network}.cardanoscan.io/tx/${pay.txHash}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {pay.txHash.slice(0, 16)}…
                        </a>
                        . It joins the history once Cardano confirms it.
                      </>
                    )}
                  </Notice>
                )}

                <div className="table-block">
                  <div className="table-block__head">
                    <div className="title-with-hint">
                      <h3 className="section-head__title" id="history-heading">
                        Payment history
                      </h3>
                      <InfoHint term="appendOnly" />
                    </div>
                    <span className="chip">
                      {payment.payments.length}{' '}
                      {payment.payments.length === 1 ? 'receipt' : 'receipts'}
                    </span>
                  </div>

                  {payment.payments.length === 0 ? (
                    <EmptyState
                      title="No payments recorded yet"
                      hint="The first payment will appear here. Once written, a receipt cannot be edited or removed."
                      icon={<ReceiptIcon />}
                    />
                  ) : (
                    <div className="table-wrap">
                      <table
                        className="data-table"
                        aria-labelledby="history-heading"
                      >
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
                  )}
                </div>

                <p className="fine-print">
                  Every payment is added to the end of the history. Earlier
                  receipts cannot be edited or removed.
                </p>
              </>
            )}
          </section>

          <aside className="workspace__rail stack" aria-label="Deposit">
            <section
              className="card card--deposit"
              aria-labelledby="deposit-heading"
            >
              <div className="card__head">
                <div className="card__identity">
                  <span className="tile tile--violet" aria-hidden="true">
                    <ShieldIcon />
                  </span>
                  <div>
                    <h2 className="card__title" id="deposit-heading">
                      Security deposit
                    </h2>
                    <p className="card__meta">
                      Locked by a contract, not a person
                      <InfoHint term="contract" />
                    </p>
                  </div>
                </div>
                {escrow !== undefined && (
                  <span className="badge-with-hint">
                    <StatusBadge tone={ESCROW_TONES[escrow.state]}>
                      {ESCROW_STATE_LABELS[escrow.state]}
                    </StatusBadge>
                    <InfoHint
                      term={ESCROW_STATE_HINTS[escrow.state]}
                      align="end"
                    />
                  </span>
                )}
              </div>

              {escrow === undefined ? (
                <EmptyState
                  title="No deposit yet"
                  hint="No security deposit has been locked for this lease yet."
                  icon={<ShieldIcon />}
                />
              ) : (
                <>
                  <div className="deposit-hero">
                    <p className="label">
                      {isSettled(escrow.state)
                        ? 'Deposit amount'
                        : 'Locked amount'}
                    </p>
                    <Amount
                      label={formatAda(escrow.depositAmount)}
                      size="xl"
                      className="deposit-hero__amount"
                    />
                    <p className="deposit-hero__note">
                      {isSettled(escrow.state)
                        ? 'Paid out and closed. The contract accepted the final signatures; nothing can move this deposit again.'
                        : "Locked by the rental contract. It moves only when the contract's rules are met, and the rules require the right signatures."}
                    </p>
                  </div>

                  <div className="state-legend" aria-hidden="true">
                    <span
                      className={
                        escrow.state === 'active'
                          ? 'state-legend__item is-current is-ok'
                          : 'state-legend__item'
                      }
                    >
                      <span className="state-legend__dot" />
                      Locked
                    </span>
                    <span
                      className={
                        escrow.state === 'in_dispute'
                          ? 'state-legend__item is-current is-warn'
                          : 'state-legend__item'
                      }
                    >
                      <span className="state-legend__dot" />
                      In dispute
                    </span>
                    <span
                      className={
                        isSettled(escrow.state)
                          ? 'state-legend__item is-current is-neutral'
                          : 'state-legend__item'
                      }
                    >
                      <span className="state-legend__dot" />
                      Closed
                    </span>
                  </div>

                  <dl className="facts facts--dense">
                    <div className="facts__item">
                      <dt>
                        Lease deadline
                        <InfoHint term="deadline" align="start" />
                      </dt>
                      <dd className="mono">
                        {formatDateTime(Number(escrow.deadline))}
                      </dd>
                    </div>
                    <div className="facts__item">
                      <dt>Landlord</dt>
                      <dd className="mono" title={escrow.landlord}>
                        {shortAddress(escrow.landlord)}
                      </dd>
                    </div>
                    <div className="facts__item">
                      <dt>Tenant</dt>
                      <dd className="mono" title={escrow.tenant}>
                        {shortAddress(escrow.tenant)}
                      </dd>
                    </div>
                    <div className="facts__item">
                      <dt>
                        Arbiter
                        <InfoHint term="arbiter" align="start" />
                      </dt>
                      <dd
                        className="mono"
                        title={DEPLOYMENT.arbiterKeyHash}
                      >
                        {shortAddress(DEPLOYMENT.arbiterKeyHash)}
                      </dd>
                    </div>
                  </dl>

                  <div className="tx-line">
                    {isLocalDevnet() ? (
                      // A local devnet's transactions are not on any explorer.
                      <span className="tx-link">
                        Opening transaction{' '}
                        {CREATE_TX_HASHES.escrow.slice(0, 12)}…
                      </span>
                    ) : (
                      <a
                        className="tx-link"
                        href={`https://${DEPLOYMENT.network}.cardanoscan.io/tx/${CREATE_TX_HASHES.escrow}`}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="View the transaction that opened this escrow in Cardanoscan"
                      >
                        View opening transaction{' '}
                        {CREATE_TX_HASHES.escrow.slice(0, 12)}…
                        <ExternalIcon size={14} />
                      </a>
                    )}
                    <InfoHint term="transaction" />
                  </div>
                </>
              )}
            </section>

            <section className="card" aria-labelledby="paths-heading">
              <div className="card__head card__head--tight">
                <div>
                  <h2 className="card__title" id="paths-heading">
                    Settlement paths
                  </h2>
                  <p className="card__meta">
                    If disputed, any two of these three decide
                    <InfoHint term="quorum" />
                  </p>
                </div>
              </div>
              <ul className="path-list">
                <li className="path">
                  <span className="tile tile--sm tile--violet" aria-hidden="true">
                    <ArrowUpRightIcon />
                  </span>
                  <div>
                    <h3 className="path__title">Release to the landlord</h3>
                    <p className="path__text">
                      Both the tenant and the landlord sign.
                    </p>
                  </div>
                </li>
                <li className="path">
                  <span className="tile tile--sm tile--green" aria-hidden="true">
                    <RefundIcon />
                  </span>
                  <div>
                    <h3 className="path__title">Refund to the tenant</h3>
                    <p className="path__text">
                      Both sign before the deadline; after it, the tenant can
                      take the deposit back alone.
                    </p>
                  </div>
                </li>
                <li className="path">
                  <span className="tile tile--sm tile--gold" aria-hidden="true">
                    <FlagIcon />
                  </span>
                  <div>
                    <h3 className="path__title">Open a dispute</h3>
                    <p className="path__text">
                      Either party can do this alone. The deposit stays locked;
                      the arbiter helps decide where it goes.
                    </p>
                  </div>
                </li>
              </ul>
            </section>
          </aside>
        </div>
      )}
    </div>
  )
}

function payLabel(
  phase: PayPhase,
  asset: PaymentAsset,
  amount: bigint,
): string {
  switch (phase) {
    case 'building':
      return 'Building the transaction…'
    case 'signing':
      return 'Waiting for your wallet…'
    case 'submitting':
      return 'Submitting…'
    default:
      return `Pay ${formatRentAmount(asset, amount)}`
  }
}
