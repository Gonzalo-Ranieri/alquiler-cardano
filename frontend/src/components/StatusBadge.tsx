import type { ReactNode } from 'react'

export type BadgeTone = 'ok' | 'warn' | 'danger' | 'neutral' | 'accent'

/**
 * A status, written out.
 *
 * The tone is decoration: the state is always spelled out in words, so the
 * badge never carries meaning through colour alone.
 */
export default function StatusBadge({
  tone,
  children,
}: {
  tone: BadgeTone
  children: ReactNode
}) {
  return (
    <span className={`status-badge status-badge--${tone}`}>
      <span className="status-badge__dot" aria-hidden="true" />
      {children}
    </span>
  )
}
