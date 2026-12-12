import { CheckIcon, CopyIcon } from './icons.tsx'
import { useClipboard } from '../lib/useClipboard.ts'

/**
 * Copy a value to the clipboard, and say whether it worked.
 *
 * The clipboard is not always there (an insecure origin, a denied permission),
 * so a failure is reported rather than swallowed — the value stays selectable
 * on the page either way.
 */
export default function CopyButton({
  text,
  label = 'Copy',
}: {
  text: string
  label?: string
}) {
  const { status, copy } = useClipboard()

  return (
    <span className="copy-button">
      <button
        type="button"
        className="btn btn--secondary"
        onClick={() => void copy(text)}
      >
        {status === 'copied' ? <CheckIcon /> : <CopyIcon />}
        <span>{label}</span>
      </button>
      <span className="copy-button__status" role="status" aria-live="polite">
        {status === 'copied' ? 'Copied to the clipboard.' : null}
        {status === 'failed'
          ? 'The clipboard is not available — select the text and copy it.'
          : null}
      </span>
    </span>
  )
}
