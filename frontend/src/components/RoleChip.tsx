export type RoleTone = 'signing' | 'observer' | 'offline' | 'pending'

/**
 * What this browser can do with the page it is on.
 *
 * The dot is decoration: the sentence always says it — "Signing as tenant",
 * "Read-only", "Wallet not connected".
 */
export default function RoleChip({
  tone,
  children,
}: {
  tone: RoleTone
  children: string
}) {
  return (
    <span className={`role-chip role-chip--${tone}`}>
      <span className="role-chip__dot" aria-hidden="true" />
      {children}
    </span>
  )
}
