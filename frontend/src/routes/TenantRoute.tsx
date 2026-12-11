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
import { tryCreateChainConnection } from '../lib/chain.ts'
import { createPaymentContract } from '../lib/contracts.ts'
import { DEPLOYMENT } from '../lib/deployment.ts'
import { describeTxError } from '../lib/errors.ts'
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
      connection.connection === undefined ||
      connectedWallet === undefined ||
      payment === undefined ||
      scripts === undefined
    ) {
      return
    }
    setPay({ phase: 'building' })
    try {
      const contract = createPaymentContract(
        connection.connection,
        connectedWallet,
      )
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
  }, [connection.connection, connectedWallet, payment, scripts])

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
      ? 'Reading the chain…'
      : payment === undefined
        ? 'Connected — no schedule'
        : isTenant
          ? 'Signing as tenant'
          : 'Read-only — not the tenant'

  return (
    <div className="page">
      <PageHeader
        eyebrow="Tenant console"
        title="Rent & deposit"
        lede="Pay an installment with one signature. The deposit stays under the protocol's control until the lease ends — or a dispute resolves it."
        aside={<RoleChip tone={roleTone}>{roleLabel}</RoleChip>}
      />

      {lease.status === 'loading' && (
        <LoadingState label="Reading the lease from the chain…" />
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
                    Append-only ledger · read from {DEPLOYMENT.network}
                  </p>
                </div>
              </div>
              {payment !== undefined && (
                <StatusBadge tone={payment.inArrears ? 'danger' : 'ok'}>
                  {payment.inArrears ? 'In arrears' : 'Up to date'}
                </StatusBadge>
              )}
            </div>

            {payment === undefined ? (
              <EmptyState
                title="No rent schedule yet"
                hint={`The deployment's schedule transaction (${DEPLOYMENT.payment.createTxHash.slice(0, 12)}…) has not produced a schedule on this network.`}
              />
            ) : (
              <>
                <div className="pay-hero">
                  <div className="pay-hero__main">
                    <p className="label">Next installment</p>
                    <Amount
                      label={formatRentAmount(payment.asset, payment.amount)}
                      size="xl"
                      className="pay-hero__amount"
                    />
                    <p className="pay-hero__period">
                      due every {formatPeriod(payment.period)}
                    </p>
                  </div>
                  <dl className="meta-list">
                    <div className="meta-list__item">
                      <dt>Next due</dt>
                      <dd>{formatDateTime(payment.nextDue)}</dd>
                    </div>
                    <div className="meta-list__item">
                      <dt>Landlord</dt>
                      <dd className="mono" title={payment.landlord}>
                        {shortAddress(payment.landlord)}
                      </dd>
                    </div>
                    <div className="meta-list__item">
                      <dt>Payments</dt>
                      <dd>{payment.payments.length}</dd>
                    </div>
                  </dl>
                </div>

                {connected && !isTenant && (
                  <Notice tone="warn">
                    This wallet is not the tenant of this schedule. Only the
                    tenant named on the schedule can pay it — connect the
                    tenant wallet ({shortAddress(DEPLOYMENT.wallets.tenant)}).
                  </Notice>
                )}

                {!connected && (
                  <Notice tone="info">
                    Connect a wallet to pay an installment.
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
                    Signed in your wallet and submitted to {DEPLOYMENT.network}.
                    One transaction, no intermediary.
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
                        . It joins the history once it is on chain.
                      </>
                    )}
                  </Notice>
                )}

                <div className="table-block">
                  <div className="table-block__head">
                    <h3 className="section-head__title" id="history-heading">
                      Payment history
                    </h3>
                    <span className="chip">
                      {payment.payments.length}{' '}
                      {payment.payments.length === 1 ? 'receipt' : 'receipts'}
                    </span>
                  </div>

                  {payment.payments.length === 0 ? (
                    <EmptyState
                      title="No payments recorded yet"
                      hint="Every payment is appended here, and it can never be edited or removed."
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
                  The history is append-only: a receipt can never be edited or
                  removed, only added to.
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
                    <p className="card__meta">Held by a Plutus V2 script</p>
                  </div>
                </div>
                {escrow !== undefined && (
                  <StatusBadge tone={ESCROW_TONES[escrow.state]}>
                    {escrow.state.replace('_', ' ')}
                  </StatusBadge>
                )}
              </div>

              {escrow === undefined ? (
                <EmptyState
                  title="No deposit on chain"
                  hint="Nobody has locked a security deposit at this escrow's address yet."
                  icon={<ShieldIcon />}
                />
              ) : (
                <>
                  <div className="deposit-hero">
                    <p className="label">
                      {escrow.state === 'released' ||
                      escrow.state === 'refunded'
                        ? 'Deposit amount'
                        : 'Locked amount'}
                    </p>
                    <Amount
                      label={formatAda(escrow.depositAmount)}
                      size="xl"
                      className="deposit-hero__amount"
                    />
                    <p className="deposit-hero__note">
                      {escrow.state === 'released' ||
                      escrow.state === 'refunded'
                        ? 'Settled on chain. The protocol accepted the final signatures and the escrow is closed.'
                        : 'Backed by the escrow script. It moves only when the protocol — and the right signatures — say so.'}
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
                      Held
                    </span>
                    <span
                      className={
                        escrow.state === 'in_dispute'
                          ? 'state-legend__item is-current is-warn'
                          : 'state-legend__item'
                      }
                    >
                      <span className="state-legend__dot" />
                      Contested
                    </span>
                    <span
                      className={
                        escrow.state === 'released' ||
                        escrow.state === 'refunded'
                          ? 'state-legend__item is-current is-neutral'
                          : 'state-legend__item'
                      }
                    >
                      <span className="state-legend__dot" />
                      Settled
                    </span>
                  </div>

                  <dl className="facts facts--dense">
                    <div className="facts__item">
                      <dt>Lease deadline</dt>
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
                      <dt>Arbiter · 2-of-3</dt>
                      <dd
                        className="mono"
                        title={DEPLOYMENT.arbiterKeyHash}
                      >
                        {shortAddress(DEPLOYMENT.arbiterKeyHash)}
                      </dd>
                    </div>
                  </dl>

                  <a
                    className="tx-link"
                    href={`https://${DEPLOYMENT.network}.cardanoscan.io/tx/${DEPLOYMENT.escrow.createTxHash}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Escrow created in tx{' '}
                    {DEPLOYMENT.escrow.createTxHash.slice(0, 12)}…
                    <ExternalIcon size={14} />
                  </a>
                </>
              )}
            </section>

            <section className="card" aria-labelledby="paths-heading">
              <div className="card__head card__head--tight">
                <div>
                  <h2 className="card__title" id="paths-heading">
                    Settlement paths
                  </h2>
                  <p className="card__meta">Who can move the deposit</p>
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
                      Both parties sign once the lease is over.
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
                      Both parties sign, or the deadline passes.
                    </p>
                  </div>
                </li>
                <li className="path">
                  <span className="tile tile--sm tile--gold" aria-hidden="true">
                    <FlagIcon />
                  </span>
                  <div>
                    <h3 className="path__title">Dispute</h3>
                    <p className="path__text">
                      The arbiter breaks the tie with one signature.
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
