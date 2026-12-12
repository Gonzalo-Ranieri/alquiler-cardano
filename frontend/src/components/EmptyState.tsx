import type { ReactNode } from 'react'

import { LinkIcon } from './icons.tsx'

/**
 * Nothing on chain yet — said plainly, with what would put something there.
 *
 * The icon is decoration; the title and hint are the content. The caller can
 * pass an action as children.
 */
export default function EmptyState({
  title,
  hint,
  icon,
  children,
}: {
  title: string
  hint?: string
  icon?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="empty-state">
      <span className="empty-state__icon" aria-hidden="true">
        {icon ?? <LinkIcon />}
      </span>
      <div className="empty-state__body">
        <p className="empty-state__title">{title}</p>
        {hint !== undefined && <p className="empty-state__hint">{hint}</p>}
        {children}
      </div>
    </div>
  )
}
