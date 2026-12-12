import { useState } from 'react'
import type { BuiltTx, TxWallet } from '@meshsdk/core'
import type { EscrowStateView } from 'alquiler-cardano-off-chain'

import CopyButton from './CopyButton.tsx'
import DownloadButton from './DownloadButton.tsx'
import ErrorSummary from './ErrorSummary.tsx'
import InfoHint from './InfoHint.tsx'
import Notice from './Notice.tsx'
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  FlagIcon,
  KeyIcon,
  ReceiptIcon,
  RefundIcon,
  ScaleIcon,
} from './icons.tsx'
import { type ChainConnection } from '../lib/chain.ts'
import { createEscrowContract } from '../lib/contracts.ts'
import { DEPLOYMENT } from '../lib/deployment.ts'
import { describeTxError } from '../lib/errors.ts'
import { isSamePaymentKey, paymentKeyOf } from '../lib/format.ts'
import { isSettled } from '../lib/glossary.ts'

// D1.2 — the escrow's write actions.
//
// Releasing, refunding and disputing the deposit need **two** signatures:
// the ledger counts the transaction's required signers, not the witnesses it
// carries (see `spec/dispute.md`). One browser, one wallet, one click — that
// cannot be honest, so it is not offered.
//
// What the browser *can* do is build the transaction and hand it over: the
// second party signs the same body in their own wallet and submits it. The
// transaction travels as the CBOR hex a CIP-30 wallet's `signTx` takes, so
// this is the artifact the UI exports.

type EscrowAction =
  | 'release'
  | 'refund'
  | 'startDispute'
  | 'resolveLandlord'
  | 'resolveTenant'

type ExportState = {
  action: EscrowAction
  cbor: string
  txHash: string
  missing: string[]
}

const ACTION_LABELS: Record<EscrowAction, string> = {
  release: 'Release to landlord',
  refund: 'Refund to tenant',
  startDispute: 'Open dispute',
  resolveLandlord: 'Resolve for the landlord',
  resolveTenant: 'Resolve for the tenant',
}

export default function EscrowActions({
  escrow,
  connect,
  wallet,
  address,
}: {
  escrow: EscrowStateView
  connect: () => Promise<{ connection?: ChainConnection; error?: string }>
  wallet: TxWallet | undefined
  address: string | undefined
}) {
  const [state, setState] = useState<
    | { status: 'idle' | 'building' }
    | { status: 'ready'; export: ExportState }
    | { status: 'error'; message: string }
  >({ status: 'idle' })

  const isLandlord = isSamePaymentKey(address, escrow.landlord)
  const isTenant = isSamePaymentKey(address, escrow.tenant)
  const isParty = isLandlord || isTenant
  const canBuild = wallet !== undefined && isParty

  async function build(action: EscrowAction) {
    if (wallet === undefined) return
    setState({ status: 'building' })
    try {
      const { connection } = await connect()
      if (connection === undefined) {
        throw new Error('The frontend is not configured to reach the chain')
      }
      const contract = createEscrowContract(connection, wallet)
      const utxo = escrow.utxo
      let built: BuiltTx
      switch (action) {
        case 'release':
          built = await contract.release(utxo)
          break
        case 'refund':
          built = await contract.refund(utxo)
          break
        case 'startDispute':
          built = await contract.startDispute(
            utxo,
            isTenant ? 'tenant' : 'landlord',
          )
          break
        case 'resolveLandlord':
          built = await contract.resolveDispute(utxo, {
            toLandlord: true,
            signers: ['landlord', 'arbiter'],
          })
          break
        case 'resolveTenant':
          built = await contract.resolveDispute(utxo, {
            toLandlord: false,
            signers: ['tenant', 'arbiter'],
          })
          break
      }
      // The second signature is collected elsewhere: this signs what the
      // connected wallet can sign, and keeps the rest open.
      await built.sign()
      setState({
        status: 'ready',
        export: {
          action,
          cbor: built.partialTx,
          txHash: built.txHash,
          missing: built.missing.map((key) => roleOf(key.keyHash, escrow)),
        },
      })
    } catch (error) {
      setState({ status: 'error', message: describeTxError(error) })
    }
  }

  if (isSettled(escrow.state)) {
    return (
      <Notice tone="info">
        {escrow.state === 'released'
          ? 'This deposit was released to the landlord.'
          : 'This deposit was refunded to the tenant.'}{' '}
        The deposit is closed; the contract accepts no further actions.
      </Notice>
    )
  }

  return (
    <div className="escrow-actions">
      <div className="section-head">
        <div>
          <p className="section-head__eyebrow">Deposit controls</p>
          <h4 className="section-head__title">
            {escrow.state === 'in_dispute'
              ? 'Decide where the deposit goes'
              : 'Release, refund, or dispute the deposit'}
          </h4>
        </div>
        <span className="chip chip--key">
          <KeyIcon size={13} />
          Two signatures
          <InfoHint term="quorum" />
        </span>
      </div>

      <p className="fine-print">
        Release and refund before the deadline need both parties. After the
        deadline, the tenant can refund alone. A dispute is opened by either
        party alone — the deposit stays locked — and resolved by any two of the
        three, including whoever receives the money.
      </p>

      <div>
        <p className="label">How the two signatures happen</p>
        <ol
          className="how-steps"
          aria-label="How a two-signature settlement happens"
        >
          <li>
            <strong>Build.</strong> This page prepares the transaction. Nothing
            is sent yet.
          </li>
          <li>
            <strong>Sign.</strong> Your wallet adds your signature.
          </li>
          <li>
            <strong>Co-sign.</strong> The other signer adds theirs to the same
            transaction.
          </li>
          <li>
            <strong>Send.</strong> It goes to Cardano, and the contract applies
            the result.
          </li>
        </ol>
      </div>

      <details className="details">
        <summary className="details__summary">
          <span>How it works technically</span>
          <ChevronDownIcon className="details__chevron" />
        </summary>
        <div className="details__body">
          <p>
            The contract counts the transaction&rsquo;s required signers
            <InfoHint term="requiredSigner" />, not the witnesses it carries
            <InfoHint term="witness" />: a key that signs only because it pays
            the fee does not count toward the two. This page exports the
            transaction as CBOR
            <InfoHint term="cbor" />, a text format the other signer&rsquo;s
            wallet can read. It carries no keys, so sharing it is safe.
          </p>
        </div>
      </details>

      {!isParty && (
        <Notice tone="warn">
          Connect the landlord or the tenant wallet to start this transaction.
        </Notice>
      )}

      <div className="action-row">
        {escrow.state === 'active' && (
          <>
            <button
              type="button"
              className="btn btn--primary"
              disabled={!canBuild || state.status === 'building'}
              onClick={() => build('release')}
            >
              <ArrowUpRightIcon />
              <span>{ACTION_LABELS.release}</span>
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              disabled={!canBuild || state.status === 'building'}
              onClick={() => build('refund')}
            >
              <RefundIcon />
              <span>{ACTION_LABELS.refund}</span>
            </button>
            <button
              type="button"
              className="btn btn--danger"
              disabled={!canBuild || state.status === 'building'}
              onClick={() => build('startDispute')}
            >
              <FlagIcon />
              <span>{ACTION_LABELS.startDispute}</span>
            </button>
          </>
        )}
        {escrow.state === 'in_dispute' && (
          <>
            <button
              type="button"
              className="btn btn--primary"
              disabled={!canBuild || state.status === 'building'}
              onClick={() => build('resolveLandlord')}
            >
              <ScaleIcon />
              <span>{ACTION_LABELS.resolveLandlord}</span>
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              disabled={!canBuild || state.status === 'building'}
              onClick={() => build('resolveTenant')}
            >
              <ScaleIcon />
              <span>{ACTION_LABELS.resolveTenant}</span>
            </button>
          </>
        )}
      </div>

      {state.status === 'building' && (
        <p className="fine-print" role="status">
          Building the transaction…
        </p>
      )}

      {state.status === 'error' && (
        <ErrorSummary
          title="The transaction was not built"
          message={state.message}
          autoFocus
        >
          <p>
            Nothing was sent to Cardano. The transaction is rebuilt from
            scratch on the next attempt.
          </p>
        </ErrorSummary>
      )}

      {state.status === 'ready' && (
        <div className="tx-export">
          <div className="tx-export__head">
            <span className="tile tile--violet" aria-hidden="true">
              <ReceiptIcon />
            </span>
            <div className="tx-export__identity">
              <h5 className="tx-export__title">
                {ACTION_LABELS[state.export.action]}
              </h5>
              <p className="tx-export__meta">
                Prepared transaction · tx{' '}
                <code title={state.export.txHash}>
                  {state.export.txHash.slice(0, 16)}…
                </code>
              </p>
            </div>
            <span
              className={
                state.export.missing.length === 0
                  ? 'chip chip--ok'
                  : 'chip chip--warn'
              }
            >
              {state.export.missing.length === 0
                ? 'Ready to send'
                : 'One more signature'}
            </span>
          </div>

          <div className="signer-panel">
            <span className="signer-panel__label">
              {state.export.missing.length === 0
                ? 'Signatures'
                : 'Still needs a signature from'}
            </span>
            {state.export.missing.length === 0 ? (
              <span className="signer-chip signer-chip--ok">
                <CheckIcon size={13} />
                none — ready to send
              </span>
            ) : (
              <ul className="signer-chips">
                {state.export.missing.map((role) => (
                  <li className="signer-chip" key={role}>
                    <KeyIcon size={13} />
                    {role}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="cbor-frame">
            <div className="cbor-frame__bar">
              <span className="cbor-frame__tag">TRANSACTION · TEXT</span>
              <span className="cbor-frame__meta">
                {state.export.cbor.length} chars
              </span>
            </div>
            <pre
              className="cbor"
              aria-label="The transaction to co-sign, in CBOR hex"
            >
              {state.export.cbor}
            </pre>
          </div>

          <div className="action-row">
            <CopyButton text={state.export.cbor} label="Copy transaction" />
            <DownloadButton
              text={state.export.cbor}
              fileName={`${state.export.action}-${state.export.txHash.slice(0, 16)}.cbor.hex`}
              label="Download transaction"
            />
          </div>

          <p className="fine-print">
            {state.export.missing.length === 0
              ? 'Your signature is on it and no other signature is needed. The transaction is complete and can be submitted as it is.'
              : 'Your signature is already on it. Send it to the other signer: they add theirs in their wallet and submit it. It contains no keys, so sharing it is safe.'}
          </p>
        </div>
      )}
    </div>
  )
}

/** The party a key hash belongs to, in words the demo can act on. */
function roleOf(keyHash: string, escrow: EscrowStateView): string {
  if (keyHash === paymentKeyOf(escrow.landlord)) return 'the landlord'
  if (keyHash === paymentKeyOf(escrow.tenant)) return 'the tenant'
  if (keyHash === DEPLOYMENT.arbiterKeyHash) return 'the arbiter'
  return `the key ${keyHash.slice(0, 8)}…`
}
