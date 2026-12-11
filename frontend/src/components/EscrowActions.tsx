import { useState } from 'react'
import type { BuiltTx, TxWallet } from '@meshsdk/core'
import type { EscrowStateView } from 'alquiler-cardano-off-chain'

import CopyButton from './CopyButton.tsx'
import DownloadButton from './DownloadButton.tsx'
import ErrorSummary from './ErrorSummary.tsx'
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
          built = await contract.startDispute(utxo, isTenant ? 'tenant' : 'landlord')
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
      <p className="notice">
        This escrow is {escrow.state}: it is over, and the protocol accepts no
        further action on it.
      </p>
    )
  }

  return (
    <div className="escrow-actions">
      <h5 className="panel__subtitle">Actions</h5>
      <p className="footnote">
        Every action here needs two signatures — the chain counts the
        transaction's required signers, not the witnesses it carries. The
        browser builds the transaction and exports it; the other party signs
        the same body in their wallet and submits it.
      </p>

      {!isParty && (
        <p className="notice notice--warn" role="status">
          Connect the landlord or the tenant wallet to build this transaction.
        </p>
      )}

      <div className="actions">
        {escrow.state === 'active' && (
          <>
            <button
              type="button"
              className="btn"
              disabled={!canBuild || state.status === 'building'}
              onClick={() => build('release')}
            >
              {ACTION_LABELS.release}
            </button>
            <button
              type="button"
              className="btn"
              disabled={!canBuild || state.status === 'building'}
              onClick={() => build('refund')}
            >
              {ACTION_LABELS.refund}
            </button>
            <button
              type="button"
              className="btn"
              disabled={!canBuild || state.status === 'building'}
              onClick={() => build('startDispute')}
            >
              {ACTION_LABELS.startDispute}
            </button>
          </>
        )}
        {escrow.state === 'in_dispute' && (
          <>
            <button
              type="button"
              className="btn"
              disabled={!canBuild || state.status === 'building'}
              onClick={() => build('resolveLandlord')}
            >
              {ACTION_LABELS.resolveLandlord}
            </button>
            <button
              type="button"
              className="btn"
              disabled={!canBuild || state.status === 'building'}
              onClick={() => build('resolveTenant')}
            >
              {ACTION_LABELS.resolveTenant}
            </button>
          </>
        )}
      </div>

      {state.status === 'building' && (
        <p className="footnote" role="status">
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
        <div className="export">
          <h5 className="panel__subtitle">
            {ACTION_LABELS[state.export.action]} — unsigned transaction
          </h5>
          <p className="footnote">
            Transaction{' '}
            <code>{state.export.txHash.slice(0, 16)}…</code>. Still missing a
            signature:{' '}
            {state.export.missing.length === 0
              ? 'nobody — this transaction is ready to submit'
              : state.export.missing.join(', ')}
            . Send the CBOR below to the other party: they sign it in their
            wallet (a partial signature) and submit it.
          </p>
          <pre className="cbor" aria-label="The unsigned transaction, in CBOR hex">
            {state.export.cbor}
          </pre>
          <div className="actions">
            <CopyButton text={state.export.cbor} label="Copy CBOR" />
            <DownloadButton
              text={state.export.cbor}
              fileName={`${state.export.action}-${state.export.txHash.slice(0, 16)}.cbor.hex`}
              label="Download CBOR"
            />
          </div>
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
