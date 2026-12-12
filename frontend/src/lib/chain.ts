import {
  BlockfrostProvider,
  type IFetcher,
  type ISubmitter,
  type NetworkInput,
} from '@meshsdk/core'

import { DEPLOYMENT, type CardanoNetwork } from './deployment.ts'
import { errorMessage } from './errors.ts'

// Where the browser reads the chain from and sends transactions to.
//
// The frontend has its own connection seam (`frontend/.env.local`, `VITE_`
// vars): browser code cannot read the Node-only root `.env` (see AGENTS.md).
// It talks to Demeter's Blockfrost-compatible API, the same endpoint the
// off-chain package uses in `off-chain/src/node.ts`.

/** Where the contract reads the chain and sends transactions. */
export type ChainProvider = IFetcher & ISubmitter

export type ChainConnection = {
  provider: ChainProvider
  network: NetworkInput
}

/** The frontend is not configured — no API key, or an unknown network. */
export class ChainConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChainConfigError'
  }
}

const NETWORKS: readonly CardanoNetwork[] = ['preview', 'preprod', 'mainnet']

/** Demeter's Blockfrost-compatible endpoint for a network. */
export function demeterBaseUrl(network: CardanoNetwork): string {
  return `https://cardano-${network}.blockfrost-m1.dmtr.host/api/v0`
}

/**
 * Build the chain provider.
 *
 * Mesh's `BlockfrostProvider` only sets an auth header in its project-id
 * mode, where it assumes Blockfrost's own `project_id` header. Demeter
 * authenticates every request with `dmtr-api-key` instead, so the header is
 * set by hand — the same workaround `off-chain/src/node.ts` uses, for the same
 * reason.
 */
export function createProvider(
  network: CardanoNetwork,
  apiKey: string,
): ChainProvider {
  const provider = new BlockfrostProvider(demeterBaseUrl(network))
  const withHeader = provider as unknown as {
    _axiosInstance: {
      defaults: { headers: { common: Record<string, string> } }
    }
  }
  withHeader._axiosInstance.defaults.headers.common['dmtr-api-key'] = apiKey
  return provider
}

/** The connection settings this browser was built with. */
export function readChainConfig(): {
  network: CardanoNetwork
  apiKey: string
} {
  const raw = (import.meta.env.VITE_CARDANO_NETWORK ?? '').trim()
  const network = (raw === '' ? DEPLOYMENT.network : raw) as CardanoNetwork
  if (!NETWORKS.includes(network)) {
    throw new ChainConfigError(
      `Unknown Cardano network "${network}". Use one of ${NETWORKS.join(', ')}.`,
    )
  }
  const apiKey = (import.meta.env.VITE_DEMETER_API_KEY ?? '').trim()
  if (apiKey === '') {
    throw new ChainConfigError(
      'VITE_DEMETER_API_KEY is not set. Copy frontend/.env.example to ' +
        'frontend/.env.local and fill in the Demeter API key — the frontend ' +
        'reads the chain straight from the browser.',
    )
  }
  return { network, apiKey }
}

/** The connection to the chain, or a configuration error. */
export function createChainConnection(): ChainConnection {
  const { network, apiKey } = readChainConfig()
  return { provider: createProvider(network, apiKey), network }
}

/**
 * The connection to the chain, or the reason there is none.
 *
 * The frontend is expected to run without an API key — it then shows the
 * leases it cannot read instead of crashing.
 */
export function tryCreateChainConnection(): {
  connection?: ChainConnection
  error?: string
} {
  try {
    return { connection: createChainConnection() }
  } catch (error) {
    return { error: errorMessage(error) }
  }
}
