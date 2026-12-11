import type { ReactNode } from 'react'

/** Nothing on chain yet — said plainly, with what would put something there. */
export default function EmptyState({
  title,
  hint,
  children,
}: {
  title: string
  hint?: string
  children?: ReactNode
}) {
  return (
    <div className="empty-state">
      <p className="empty-state__title">{title}</p>
      {hint !== undefined && <p className="empty-state__hint">{hint}</p>}
      {children}
    </div>
  )
}
