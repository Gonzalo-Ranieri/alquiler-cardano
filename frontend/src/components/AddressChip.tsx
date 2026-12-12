import { CheckIcon, CopyIcon, ExternalIcon } from './icons.tsx'
import { shortAddress } from '../lib/format.ts'
import { useClipboard } from '../lib/useClipboard.ts'

/**
 * A chain address, shortened and copyable — the way an explorer shows one.
 *
 * The full address lives in `title`, so hovering (or a screen reader that
 * reads the title) gets the whole value; the copy button writes all of it.
 */
export default function AddressChip({
  address,
  label,
  href,
}: {
  address: string
  label?: string
  href?: string
}) {
  const { status, copy } = useClipboard()

  return (
    <span className="addr-chip">
      {label !== undefined && (
        <span className="addr-chip__label">{label}</span>
      )}
      <code className="addr-chip__value" title={address}>
        {shortAddress(address)}
      </code>
      <button
        type="button"
        className="icon-btn"
        aria-label={`Copy ${label ?? 'address'}`}
        onClick={() => void copy(address)}
      >
        {status === 'copied' ? (
          <CheckIcon size={15} />
        ) : (
          <CopyIcon size={15} />
        )}
      </button>
      {href !== undefined && (
        <a
          className="icon-btn"
          href={href}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${label ?? 'address'} in Cardanoscan`}
        >
          <ExternalIcon size={15} />
        </a>
      )}
      <span className="visually-hidden" role="status" aria-live="polite">
        {status === 'copied' ? 'Copied to the clipboard.' : null}
        {status === 'failed'
          ? 'The clipboard is not available — select the text and copy it.'
          : null}
      </span>
    </span>
  )
}
