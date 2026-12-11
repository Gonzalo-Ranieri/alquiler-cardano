import {
  DepositEscrowContract,
  PaymentContract,
} from 'alquiler-cardano-off-chain'
import type { TxWallet } from '@meshsdk/core'

import type { ChainConnection } from './chain.ts'
import { DEPLOYMENT } from './deployment.ts'

// The two contracts the dashboards read and (for the tenant) write.
//
// Both are built from the same provider and the same connected wallet, so a
// transaction built here is signed and submitted by the wallet the user
// connected — no key ever lives in the browser.
//
// The escrow is *parameterised* with the deployment's arbiter key hash: a
// contract that did not apply the parameter would derive a different script
// address than the chain runs, and the deposit would lock where nobody could
// spend it from (see `spec/dispute.md`).

export function createEscrowContract(
  connection: ChainConnection,
  wallet: TxWallet,
): DepositEscrowContract {
  return new DepositEscrowContract({
    provider: connection.provider,
    network: connection.network,
    wallet,
    arbiterKeyHash: DEPLOYMENT.arbiterKeyHash,
  })
}

export function createPaymentContract(
  connection: ChainConnection,
  wallet: TxWallet,
): PaymentContract {
  return new PaymentContract({
    provider: connection.provider,
    network: connection.network,
    wallet,
  })
}
