// Deployment constants for the preprod demo deployment (D3a/D3b).
//
// Everything here is public on-chain information: script hashes, addresses,
// transaction hashes and the demo wallets' addresses. The arbiter's key hash is
// not a secret either — it is a *parameter* of the `deposit_escrow` validator
// (see `spec/dispute.md`), and it is what fixes the escrow's script address.
//
// These are the values of the deployment the frontend talks to. They are not
// configurable at runtime: a frontend that derives a different script address
// than the chain runs would lock funds where nobody can spend them.

export type CardanoNetwork = 'preview' | 'preprod' | 'mainnet'

/**
 * The arbiter's payment key hash: the deployment constant of the two-of-three
 * dispute quorum. Changing it changes the escrow's script address and
 * invalidates the registered preprod transaction.
 */
export const ARBITER_KEY_HASH =
  '1c9905666f79076e74a789770c25f4ab3624b3baee851db66b3b97b6'

export const DEPLOYMENT = {
  network: 'preprod' as CardanoNetwork,
  arbiterKeyHash: ARBITER_KEY_HASH,
  escrow: {
    scriptHash: '06894386ef3d416a3de05be138241224b6d9207268567965e1f712b8',
    address: 'addr_test1wqrgjsuxau75z63aupd7zwpyzgjtdkfqwf59v7t9u8m39wqu2hxqw',
    /** The transaction that created the deposit (ticket B1). */
    createTxHash:
      '20aa84d66b2dcd8c1efffbfb82047d1058f0b7ecd5c6c34afa74b600b7e10f85',
  },
  payment: {
    policyId: 'bf2bd6a3f6771247ee6aabb788a8ce11c9e020d76ae22ea6524f4f87',
    address: 'addr_test1wp6lzhf6uf5vqzpqgql5ky20394mtdj4dkk5wv6jsckp9mqgp0h0v',
    /** The transaction that created the rent schedule (ticket B2). */
    createTxHash:
      'aaf78bf914bed16f9921084e0db17753f82785d6702dc9e13f840520cbda48eb',
  },
  /** The demo wallets, so the demo operator knows which one to connect. */
  wallets: {
    landlord:
      'addr_test1qqgrc8dcvz0jykp4xxgx3dg5quy55pr5n4xdzxqu0x6hp4x9e6h6rgu5zatqu2rarnu34dwdejnwt34tjrv8q7ml6akqg0dtyf',
    tenant:
      'addr_test1qz9gpa3gc5fek7q04sp2kku4d9k3parsyu2wgpyy87zsjz8upm6aehjft43dgcwxpxp42vfvlaq9v5cg6w78gzv687hq86kugr',
    arbiter:
      'addr_test1qqwfjptxdauswmn557yhwrp97j4nvf9nhthg28dkdvae0d4kwvhtrepaenh9ny6582mvs97uuzqrwkfjjndrk9ygvars6hj5s3',
  },
} as const

/**
 * The transaction hashes the console should read from, overridable for a
 * local devnet.
 *
 * The script hashes and addresses above are not overridable on purpose: a
 * frontend that derives a different script address than the chain runs would
 * lock funds where nobody can spend them. The transaction hashes are a
 * different kind of value — they are *where to look*, not *what to build* — so
 * pointing them at a local devnet is safe, and it is what makes the console
 * usable against the chain the project's own tests run on.
 *
 * The escrow address is a function of the blueprint and the arbiter key hash,
 * so seeding a local devnet with `1c990566…` puts the deposit at the address
 * above with no override at all. The schedule's policy id is derived from a
 * seed UTxO, so a locally created schedule does need its hash supplied here.
 */
export const CREATE_TX_HASHES = {
  escrow:
    (import.meta.env.VITE_ESCROW_CREATE_TX_HASH ?? '').trim() ||
    DEPLOYMENT.escrow.createTxHash,
  payment:
    (import.meta.env.VITE_PAYMENT_CREATE_TX_HASH ?? '').trim() ||
    DEPLOYMENT.payment.createTxHash,
} as const
