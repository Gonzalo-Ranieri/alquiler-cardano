import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'

import { AlertTriangleIcon } from './icons.tsx'

/**
 * The summary of a failure: what broke, and what to do about it.
 *
 * It is focusable and announced (`role="alert"`), and it takes the focus when
 * a submission fails, so a keyboard or screen-reader user lands on the reason
 * instead of hunting for it. The inline detail stays on the page.
 */
export default function ErrorSummary({
  title,
  message,
  onRetry,
  retryLabel = 'Try again',
  children,
  autoFocus = false,
}: {
  title: string
  message: string
  onRetry?: () => void
  retryLabel?: string
  children?: ReactNode
  autoFocus?: boolean
}) {
  const titleId = useId()
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (autoFocus) container.current?.focus()
  }, [autoFocus])

  return (
    <div
      className="error-summary"
      role="alert"
      tabIndex={-1}
      aria-labelledby={titleId}
      ref={container}
    >
      <span className="error-summary__icon" aria-hidden="true">
        <AlertTriangleIcon />
      </span>
      <div className="error-summary__body">
        <h3 className="error-summary__title" id={titleId}>
          {title}
        </h3>
        <p className="error-summary__message">{message}</p>
        {children}
        {onRetry !== undefined && (
          <button
            type="button"
            className="btn btn--secondary"
            onClick={onRetry}
          >
            {retryLabel}
          </button>
        )}
      </div>
    </div>
  )
}
