import { deserializeAddress } from '@meshsdk/core'

import type { PaymentAsset } from 'alquiler-cardano-off-chain'

// Formatting helpers for the dashboards: amounts, dates and addresses.
//
// Everything here is deterministic (no locale, no timezone surprise), so the
// same value always reads the same way in the UI and in the tests.

const LOVELACE_PER_ADA = 1_000_000n

/** `50_000_000n` → `50 ADA`. */
export function formatAda(lovelace: bigint): string {
  const sign = lovelace < 0n ? '-' : ''
  const abs = lovelace < 0n ? -lovelace : lovelace
  const whole = abs / LOVELACE_PER_ADA
  const fraction = (abs % LOVELACE_PER_ADA)
    .toString()
    .padStart(6, '0')
    .replace(/0+$/, '')
  return `${sign}${whole}${fraction === '' ? '' : `.${fraction}`} ADA`
}

/** The rent asset: lovelace, or a native asset by policy id and name. */
export function formatRentAsset(asset: PaymentAsset): string {
  if (asset.policyId === '' && asset.assetName === '') return 'lovelace (ADA)'
  const name = hexToText(asset.assetName)
  return `${name} · ${asset.policyId.slice(0, 12)}…`
}

/** The amount of the rent, in its own asset's units. */
export function formatRentAmount(asset: PaymentAsset, amount: bigint): string {
  if (asset.policyId === '' && asset.assetName === '') return formatAda(amount)
  return `${amount} ${hexToText(asset.assetName)}`
}

/** A POSIX timestamp in milliseconds, in UTC. */
export function formatDateTime(milliseconds: number): string {
  if (!Number.isFinite(milliseconds)) return 'unknown'
  const date = new Date(milliseconds)
  const pad = (value: number) => value.toString().padStart(2, '0')
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}` +
    ` ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`
  )
}

/** A period in milliseconds, as days/hours/minutes. */
export function formatPeriod(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return 'unknown'
  const minutes = Math.round(milliseconds / 60_000)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} h`
  return `${Math.round(hours / 24)} days`
}

/** `addr_test1qqgr…zatqu2` — enough to recognise an address, not enough to use it. */
export function shortAddress(address: string): string {
  if (address.length <= 24) return address
  return `${address.slice(0, 12)}…${address.slice(-6)}`
}

/**
 * The payment key hash of an address.
 *
 * Addresses are compared by their payment key, not by their text: the datum
 * carries an address without a stake credential, while a wallet hands out a
 * full base address. The same key behind both means the same wallet.
 */
export function paymentKeyOf(address: string | undefined): string | undefined {
  if (address === undefined || address === '') return undefined
  try {
    const { pubKeyHash } = deserializeAddress(address)
    return pubKeyHash === '' ? undefined : pubKeyHash
  } catch {
    return undefined
  }
}

/** Whether two addresses are the same payment key. */
export function isSamePaymentKey(
  left: string | undefined,
  right: string | undefined,
): boolean {
  const leftKey = paymentKeyOf(left)
  const rightKey = paymentKeyOf(right)
  return leftKey !== undefined && leftKey === rightKey
}

/** Hex to text, for an asset name stored as bytes. */
export function hexToText(hex: string): string {
  if (hex === '' || hex.length % 2 !== 0) return hex
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
    if (Number.isNaN(byte)) return hex
    bytes[index] = byte
  }
  return new TextDecoder().decode(bytes)
}
