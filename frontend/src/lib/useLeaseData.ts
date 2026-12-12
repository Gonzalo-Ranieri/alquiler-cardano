import type { TxWallet } from '@meshsdk/core'
import type {
  EscrowStateView,
  PaymentScripts,
  PaymentState,
} from 'alquiler-cardano-off-chain'

import type { ChainConnection } from './chain.ts'
import { createEscrowContract, createPaymentContract } from './contracts.ts'
import { CREATE_TX_HASHES } from './deployment.ts'
import { errorMessage } from './errors.ts'
import { resolvePaymentScripts } from './paymentSchedule.ts'
import { useAsync, type AsyncState } from './useAsync.ts'
import { READ_ONLY_WALLET } from './wallet.ts'

// Reading a lease: the deposit escrow and the rent schedule, from the chain.
//
// Both dashboards (D1.1/D1.2 and D2.1/D2.2) read the same two things, so
// they read them the same way: one escrow UTxO and one rent schedule, with
// the states the protocol gives them.
//
// A wallet is optional: the reads need no key. Only the writes need one, and
// they ask for it at the point of the write.

export type LeaseData = {
  escrow: EscrowStateView | undefined
  scripts: PaymentScripts | undefined
  payment: PaymentState | undefined
  /** The schedule could not be read — the escrow still could. */
  paymentError: string | undefined
}

export function useLeaseData(
  connect: () => Promise<{ connection?: ChainConnection; error?: string }>,
  wallet: TxWallet | undefined,
  walletAddress: string | undefined,
): AsyncState<LeaseData> {
  return useAsync(async () => {
    const { connection, error: configError } = await connect()
    if (connection === undefined) {
      throw new Error(
        configError ?? 'The frontend is not configured to reach the chain',
      )
    }
    const readWallet = wallet ?? READ_ONLY_WALLET
    const escrowContract = createEscrowContract(connection, readWallet)
    const paymentContract = createPaymentContract(connection, readWallet)

    const escrow = await escrowContract.readEscrowState()

    let scripts: PaymentScripts | undefined
    let payment: PaymentState | undefined
    let paymentError: string | undefined
    try {
      scripts = await resolvePaymentScripts(
        paymentContract,
        connection.provider,
        CREATE_TX_HASHES.payment,
      )
      payment =
        scripts === undefined ? undefined : await paymentContract.readState(scripts)
    } catch (error) {
      // The rent schedule is read on its own: a failure there must not hide
      // the deposit, but it must not be swallowed either.
      paymentError = errorMessage(error)
    }

    return { escrow, scripts, payment, paymentError }
  }, [connect, walletAddress])
}
