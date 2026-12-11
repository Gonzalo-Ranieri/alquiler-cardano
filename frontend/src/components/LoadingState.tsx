/** The chain is being read — announced, so it is not just a blank panel. */
export default function LoadingState({ label }: { label: string }) {
  return (
    <p className="loading-state" role="status" aria-live="polite">
      <span className="loading-state__spinner" aria-hidden="true" />
      {label}
    </p>
  )
}
