import {
  BlockfrostProvider,
  YaciProvider,
  customNetwork,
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
 * A local devnet wins over Demeter, exactly as it does on the Node side: if
 * `VITE_INDEXER_URL` is set, the app reads and submits against that
 * Blockfrost-compatible endpoint (Yaci DevKit serves one at
 * `http://localhost:8080/api/v1/`) and no key is involved. Otherwise it talks
 * to Demeter, which authenticates every request with `dmtr-api-key`.
 *
 * Mesh's `BlockfrostProvider` only sets an auth header in its project-id mode,
 * where it assumes Blockfrost's own `project_id` header, so for Demeter the
 * header is set by hand — the same workaround `off-chain/src/node.ts` uses.
 */
export function createProvider(
  network: CardanoNetwork,
  apiKey: string,
  indexerUrl: string,
): ChainProvider {
  if (indexerUrl !== '') {
    return new YaciProvider(indexerUrl) as unknown as ChainProvider
  }
  const provider = new BlockfrostProvider(demeterBaseUrl(network))
  const withHeader = provider as unknown as {
    _axiosInstance: {
      defaults: { headers: { common: Record<string, string> } }
    }
  }
  withHeader._axiosInstance.defaults.headers.common['dmtr-api-key'] = apiKey
  return provider
}

/**
 * Whether the console is reading a local devnet rather than a public network.
 *
 * A devnet's transactions do not exist on an explorer, so a link to one would
 * be a 404 dressed as evidence.
 */
export function isLocalDevnet(): boolean {
  return (import.meta.env.VITE_INDEXER_URL ?? '').trim() !== ''
}

/** The connection settings this browser was built with. */
export function readChainConfig(): {
  network: CardanoNetwork
  apiKey: string
  indexerUrl: string
} {
  const raw = (import.meta.env.VITE_CARDANO_NETWORK ?? '').trim()
  const network = (raw === '' ? DEPLOYMENT.network : raw) as CardanoNetwork
  if (!NETWORKS.includes(network)) {
    throw new ChainConfigError(
      `Unknown Cardano network "${network}". Use one of ${NETWORKS.join(', ')}.`,
    )
  }
  const indexerUrl = (import.meta.env.VITE_INDEXER_URL ?? '').trim()
  const apiKey = (import.meta.env.VITE_DEMETER_API_KEY ?? '').trim()
  // A local devnet needs no key; anything else does.
  if (indexerUrl === '' && apiKey === '') {
    throw new ChainConfigError(
      'No chain connection is configured. Set VITE_INDEXER_URL to a local ' +
        'devnet (e.g. http://localhost:8080/api/v1/), or copy frontend/.env.example ' +
        'to frontend/.env.local and fill in the Demeter API key — the frontend ' +
        'reads the chain straight from the browser.',
    )
  }
  return { network, apiKey, indexerUrl }
}

/** The connection to the chain, or a configuration error. */
export async function createChainConnection(): Promise<ChainConnection> {
  const { network, apiKey, indexerUrl } = readChainConfig()
  const provider = createProvider(network, apiKey, indexerUrl)
  return {
    provider,
    network: await resolveNetworkInput(network, indexerUrl, provider),
  }
}

/**
 * The `network` a transaction builder must use.
 *
 * Preprod, preview and mainnet have fixed slot clocks, so the name is enough.
 * A local devnet restarts with a new genesis: its slot 0 is *today*, not
 * 2022, so a builder told "preprod" would convert a POSIX validity bound into
 * a slot about four and a half years in the devnet's future, and the node
 * would reject every transaction that carries one. The slot length and the
 * start time therefore come from the devnet itself, exactly as
 * `off-chain/src/node.ts`'s `resolveNetwork` does on the Node side.
 */
async function resolveNetworkInput(
  network: CardanoNetwork,
  indexerUrl: string,
  provider: ChainProvider,
): Promise<NetworkInput> {
  if (indexerUrl === '') return network

  let slotLengthMs = 1000
  let epochLength = 432000
  let magic: number | undefined
  try {
    const genesis = await (provider as unknown as {
      get: (path: string) => Promise<Record<string, unknown>>
    }).get('genesis')
    if (Number(genesis?.slot_length) > 0) {
      slotLengthMs = Number(genesis.slot_length) * 1000
    }
    if (Number(genesis?.epoch_length) > 0) {
      epochLength = Number(genesis.epoch_length)
    }
    if (Number.isSafeInteger(genesis?.network_magic)) {
      magic = Number(genesis.network_magic)
    }
  } catch {
    // No genesis endpoint (Yaci Store): keep the devnet default of 1 s slots.
  }
  const block = await (provider as unknown as {
    get: (path: string) => Promise<Record<string, unknown>>
  }).get('blocks/latest')
  const slot = Number(block?.slot)
  const time = Number(block?.time)
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new ChainConfigError(
      'The devnet returned no latest block, so its slot timing cannot be derived.',
    )
  }
  return customNetwork({
    name: 'devnet',
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  })
}

/**
 * The connection to the chain, or the reason there is none.
 *
 * The frontend is expected to run without an API key — it then shows the
 * leases it cannot read instead of crashing.
 */
export async function tryCreateChainConnection(): Promise<{
  connection?: ChainConnection
  error?: string
}> {
  try {
    return { connection: await createChainConnection() }
  } catch (error) {
    return { error: errorMessage(error) }
  }
}
