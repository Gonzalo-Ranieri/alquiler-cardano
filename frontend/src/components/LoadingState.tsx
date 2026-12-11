/**
 * The chain is being read — a skeleton that holds the page's shape, plus a
 * label for anyone who is not looking at it.
 */
export default function LoadingState({ label }: { label: string }) {
  return (
    <div
      className="loading-card"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <p className="loading-card__label">
        <span className="loading-card__spinner" aria-hidden="true" />
        {label}
      </p>
      <div className="skeleton-grid" aria-hidden="true">
        <div className="skeleton skeleton--title" />
        <div className="skeleton skeleton--line" />
        <div className="skeleton skeleton--line skeleton--short" />
        <div className="skeleton skeleton--block" />
      </div>
    </div>
  )
}
