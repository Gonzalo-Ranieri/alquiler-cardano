/**
 * A money amount, split into its number and its unit.
 *
 * The number is the loud part; the unit is a quiet label. Both live in the
 * same element, so the text reads "100 ADA" to a screen reader, a test, or a
 * copy-paste — only the typography separates them.
 */
export default function Amount({
  label,
  size = 'md',
  className = '',
}: {
  label: string
  size?: 'md' | 'lg' | 'xl'
  className?: string
}) {
  const match = /^(.*\S)\s+(\S+)$/.exec(label)
  const value = match?.[1] ?? label
  const unit = match?.[2]

  return (
    <span className={`amount amount--${size} ${className}`.trim()}>
      <span className="amount__value">{value}</span>
      {unit !== undefined && (
        <>
          {' '}
          <span className="amount__unit">{unit}</span>
        </>
      )}
    </span>
  )
}
