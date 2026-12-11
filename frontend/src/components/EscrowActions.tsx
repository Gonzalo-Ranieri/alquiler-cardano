import { useState } from 'react'
import type { BuiltTx, TxWallet } from '@meshsdk/core'
import type { EscrowStateView } from 'alquiler-cardano-off-chain'

import CopyButton from './CopyButton.tsx'
import DownloadButton from './DownloadButton.tsx'
import ErrorSummary from './ErrorSummary.tsx'
import Notice from './Notice.tsx'
import {
  ArrowUpRightIcon,
  CheckIcon,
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
  connection,
  wallet,
  address,
}: {
  escrow: EscrowStateView
  connection: ChainConnection | undefined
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
  const canBuild = connection !== undefined && wallet !== undefined && isParty

  async function build(action: EscrowAction) {
    if (connection === undefined || wallet === undefined) return
    setState({ status: 'building' })
    try {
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

  if (escrow.state === 'released' || escrow.state === 'refunded') {
    return (
      <Notice tone="info">
        This escrow is {escrow.state}: it is over, and the protocol accepts no
        further action on it.
      </Notice>
    )
  }

  return (
    <div className="escrow-actions">
      <div className="section-head">
        <div>
          <p className="section-head__eyebrow">Escrow controls</p>
          <h4 className="section-head__title">Settle the deposit</h4>
        </div>
        <span className="chip chip--key">
          <KeyIcon size={13} />
          2 signatures
        </span>
      </div>

      <p className="fine-print">
        Every action here needs two signatures — the chain counts the
        transaction&rsquo;s required signers, not the witnesses it carries. This
        browser builds the transaction and signs with the connected key; the
        other party signs the same body in their wallet and submits it.
      </p>

      {!isParty && (
        <Notice tone="warn">
          Connect the landlord or the tenant wallet to build this transaction.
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
            Nothing was sent to the chain. The transaction is rebuilt from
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
                Unsigned transaction · tx{' '}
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
                ? 'Ready to submit'
                : 'Awaiting signature'}
            </span>
          </div>

          <div className="signer-panel">
            <span className="signer-panel__label">
              Signatures still needed
            </span>
            {state.export.missing.length === 0 ? (
              <span className="signer-chip signer-chip--ok">
                <CheckIcon size={13} />
                none — ready to submit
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
              <span className="cbor-frame__tag">CBOR · HEX</span>
              <span className="cbor-frame__meta">
                {state.export.cbor.length} chars
              </span>
            </div>
            <pre
              className="cbor"
              aria-label="The unsigned transaction, in CBOR hex"
            >
              {state.export.cbor}
            </pre>
          </div>

          <div className="action-row">
            <CopyButton text={state.export.cbor} label="Copy CBOR" />
            <DownloadButton
              text={state.export.cbor}
              fileName={`${state.export.action}-${state.export.txHash.slice(0, 16)}.cbor.hex`}
              label="Download CBOR"
            />
          </div>

          <p className="fine-print">
            Send the CBOR above to the other signer: they sign it in a CIP-30
            wallet (a partial signature) and submit the signed transaction.
            Sharing the body is safe — it carries no key.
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
