import type { TxWallet } from '@meshsdk/core'

/**
 * A wallet that can read but never sign.
 *
 * The dashboards show the state of a lease before any wallet is connected:
 * reading the chain needs no key. Every write path throws, so a read can
 * never be mistaken for a write, and the UI asks for a wallet before it
 * offers an action.
 */
export const READ_ONLY_WALLET: TxWallet = {
  getNetworkId: async () => 0,
  getChangeAddress: async () => {
    throw new Error('No wallet connected')
  },
  getUtxos: async () => [],
  signTx: async () => {
    throw new Error('No wallet connected')
  },
}
