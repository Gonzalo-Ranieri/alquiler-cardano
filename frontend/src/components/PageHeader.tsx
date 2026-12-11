import type { ReactNode } from 'react'

/** The top of a console: what this page is, in one line, with room for a state. */
export default function PageHeader({
  eyebrow,
  title,
  lede,
  aside,
}: {
  eyebrow: string
  title: string
  lede: string
  aside?: ReactNode
}) {
  return (
    <header className="page-head">
      <div className="page-head__copy">
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="page-head__title">{title}</h1>
        <p className="page-head__lede">{lede}</p>
      </div>
      {aside !== undefined && <div className="page-head__aside">{aside}</div>}
    </header>
  )
}
