import type { ReactNode } from 'react'

import {
  AlertTriangleIcon,
  CheckIcon,
  InfoIcon,
} from './icons.tsx'

export type NoticeTone = 'info' | 'warn' | 'ok'

/**
 * A message that sits in the page, not in a modal.
 *
 * It is announced (`role="status"`), and the icon is positioned out of the
 * text flow so the message stays one readable paragraph rather than a row of
 * flex items. The tone is a hint; the words are what carry the meaning.
 */
export default function Notice({
  tone = 'info',
  children,
}: {
  tone?: NoticeTone
  children: ReactNode
}) {
  return (
    <div className={`notice notice--${tone}`} role="status">
      {tone === 'warn' && <AlertTriangleIcon className="notice__icon" />}
      {tone === 'ok' && <CheckIcon className="notice__icon" />}
      {tone === 'info' && <InfoIcon className="notice__icon" />}
      {children}
    </div>
  )
}
