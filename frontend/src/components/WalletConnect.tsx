import { CardanoWallet, useWallet } from '@meshsdk/react'

// Shared CIP-30 wallet-connect widget (scaffold task item 4). Both the
// landlord routes (D1.2) and the tenant routes (D2.2) need a connected
// wallet — this proves MeshJS/CIP-30 connect is wired end to end so neither
// ticket has to build it from scratch.
export default function WalletConnect() {
  const { connected, name } = useWallet()

  return (
    <div>
      <CardanoWallet />
      <p>
        {connected ? `Connected: ${name}` : 'No wallet connected yet.'}
      </p>
    </div>
  )
}
