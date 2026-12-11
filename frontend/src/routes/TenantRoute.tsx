import { useCallback, useState } from 'react'
import { useWallet } from '@meshsdk/react'
import type { TxWallet } from '@meshsdk/core'
import type {
  EscrowStateView,
  PaymentAsset,
  PaymentScripts,
  PaymentState,
} from 'alquiler-cardano-off-chain'

import EmptyState from '../components/EmptyState.tsx'
import ErrorSummary from '../components/ErrorSummary.tsx'
import LoadingState from '../components/LoadingState.tsx'
import StatusBadge, { type BadgeTone } from '../components/StatusBadge.tsx'
import WalletConnect from '../components/WalletConnect.tsx'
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

  return (
    <div className="page">
      <header className="page__header">
        <div>
          <h2 className="page__title">Tenant</h2>
          <p className="page__subtitle">
            Pay your rent and watch your deposit. Everything here is read from
            the chain.
          </p>
        </div>
        <WalletConnect />
      </header>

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
        <>
          <section className="panel" aria-labelledby="rent-heading">
            <div className="panel__head">
              <h3 className="panel__title" id="rent-heading">
                Rent schedule
              </h3>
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
                <dl className="facts">
                  <div className="facts__item">
                    <dt>Amount per period</dt>
                    <dd>{formatRentAmount(payment.asset, payment.amount)}</dd>
                  </div>
                  <div className="facts__item">
                    <dt>Period</dt>
                    <dd>{formatPeriod(payment.period)}</dd>
                  </div>
                  <div className="facts__item">
                    <dt>Next due</dt>
                    <dd>{formatDateTime(payment.nextDue)}</dd>
                  </div>
                  <div className="facts__item">
                    <dt>Landlord</dt>
                    <dd title={payment.landlord}>
                      {shortAddress(payment.landlord)}
                    </dd>
                  </div>
                </dl>

                {connected && !isTenant && (
                  <p className="notice notice--warn" role="status">
                    This wallet is not the tenant of this schedule. Only the
                    tenant named on the schedule can pay it — connect the
                    tenant wallet ({shortAddress(DEPLOYMENT.wallets.tenant)}).
                  </p>
                )}

                {!connected && (
                  <p className="notice" role="status">
                    Connect a wallet to pay an installment.
                  </p>
                )}

                <div className="actions">
                  <button
                    type="button"
                    className="btn btn--primary btn--large"
                    onClick={payInstallment}
                    disabled={!canPay}
                  >
                    {payLabel(pay.phase, payment.asset, payment.amount)}
                  </button>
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
                  <p className="notice notice--ok" role="status">
                    Payment submitted.{' '}
                    {pay.txHash !== undefined && (
                      <>
                        Transaction{' '}
                        <a
                          href={`https://preprod.cardanoscan.io/tx/${pay.txHash}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {pay.txHash.slice(0, 16)}…
                        </a>
                        . It joins the history once it is on chain.
                      </>
                    )}
                  </p>
                )}

                <h4 className="panel__subtitle" id="history-heading">
                  Payment history
                </h4>
                {payment.payments.length === 0 ? (
                  <EmptyState
                    title="No payments recorded yet"
                    hint="Every payment is appended here, and it can never be edited or removed."
                  />
                ) : (
                  <div className="table-wrap">
                    <table
                      className="data-table"
                      aria-labelledby="history-heading"
                    >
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
                            <td>
                              {formatRentAmount(payment.asset, receipt.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <p className="footnote">
                  {payment.payments.length} receipt
                  {payment.payments.length === 1 ? '' : 's'} · the history is
                  append-only.
                </p>
              </>
            )}
          </section>

          <section className="panel" aria-labelledby="deposit-heading">
            <div className="panel__head">
              <h3 className="panel__title" id="deposit-heading">
                Security deposit
              </h3>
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
              />
            ) : (
              <dl className="facts">
                <div className="facts__item">
                  <dt>Amount</dt>
                  <dd>{formatAda(escrow.depositAmount)}</dd>
                </div>
                <div className="facts__item">
                  <dt>Lease deadline</dt>
                  <dd>{formatDateTime(Number(escrow.deadline))}</dd>
                </div>
                <div className="facts__item">
                  <dt>Landlord</dt>
                  <dd title={escrow.landlord}>
                    {shortAddress(escrow.landlord)}
                  </dd>
                </div>
                <div className="facts__item">
                  <dt>Tenant</dt>
                  <dd title={escrow.tenant}>{shortAddress(escrow.tenant)}</dd>
                </div>
              </dl>
            )}
          </section>
        </>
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
