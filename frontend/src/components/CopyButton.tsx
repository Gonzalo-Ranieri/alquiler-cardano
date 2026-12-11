import { useState } from 'react'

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
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle')

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setStatus('copied')
    } catch {
      setStatus('failed')
    }
  }

  return (
    <span className="copy-button">
      <button type="button" className="btn btn--secondary" onClick={copy}>
        {label}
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
