import { CardanoWallet, useWallet } from '@meshsdk/react'

import { WalletIcon } from './icons.tsx'

// Shared CIP-30 wallet-connect widget. The button is MeshJS's (it opens the
// wallet picker and handles the CIP-30 handshake); everything around it is
// the console's own chrome. Both landlord and tenant routes rely on the same
// wallet state through MeshProvider in `main.tsx`.
export default function WalletConnect() {
  const { connected, name } = useWallet()

  const walletName =
    typeof name === 'string' && name !== '' ? name : 'Wallet'

  return (
    <div className="wallet-connect">
      <span
        className={
          connected
            ? 'wallet-connect__status is-connected'
            : 'wallet-connect__status'
        }
        aria-live="polite"
      >
        <span className="wallet-connect__dot" aria-hidden="true" />
        <span className="wallet-connect__icon" aria-hidden="true">
          <WalletIcon size={14} />
        </span>
        <span className="wallet-connect__text">
          {connected ? `${walletName} connected` : 'No wallet connected'}
        </span>
      </span>
      <div className="wallet-connect__action">
        <CardanoWallet isDark label="Connect wallet" />
      </div>
    </div>
  )
}
