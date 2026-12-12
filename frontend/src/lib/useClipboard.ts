import { useCallback, useState } from 'react'

/**
 * Copy text to the clipboard, and say whether it worked.
 *
 * The clipboard is not always there (an insecure origin, a denied
 * permission), so a failure is reported rather than swallowed. The component
 * that uses this keeps the value on screen either way, so it stays selectable.
 */
export type ClipboardStatus = 'idle' | 'copied' | 'failed'

export function useClipboard() {
  const [status, setStatus] = useState<ClipboardStatus>('idle')

  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setStatus('copied')
    } catch {
      setStatus('failed')
    }
  }, [])

  return { status, copy }
}
