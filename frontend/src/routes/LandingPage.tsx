import { Link } from 'react-router-dom'

import {
  ArrowRightIcon,
  FlagIcon,
  KeyIcon,
  ReceiptIcon,
  ScaleIcon,
  ShieldIcon,
} from '../components/icons.tsx'
import { DEPLOYMENT } from '../lib/deployment.ts'

// The way into the two consoles. Not a marketing page: a protocol overview
// with the same data language as the dashboards — mono facts, quiet labels,
// one strong headline.

export default function LandingPage() {
  return (
    <div className="landing">
      <section className="hero">
        <div className="hero__copy">
          <p className="eyebrow">
            <span className="net-chip net-chip--inline">
              <span className="net-chip__dot" aria-hidden="true" />
              {DEPLOYMENT.network}
            </span>
            Cardano rental escrow
          </p>
          <h1 className="hero__title">
            Rent that
            <br />
            proves itself<span className="hero__dot">.</span>
          </h1>
          <p className="hero__lede">
            A security deposit locked in a Plutus script. A rent ledger that
            only grows. Two parties and an arbiter — nobody in the middle
            holding the money.
          </p>
          <div className="hero__actions">
            <Link className="btn btn--primary btn--large" to="/tenant">
              <span>Open tenant console</span>
              <ArrowRightIcon />
            </Link>
            <Link className="btn btn--secondary btn--large" to="/landlord">
              <span>Open landlord console</span>
              <ArrowRightIcon />
            </Link>
          </div>
          <dl className="hero__facts">
            <div>
              <dt>Network</dt>
              <dd>{DEPLOYMENT.network}</dd>
            </div>
            <div>
              <dt>Quorum</dt>
              <dd>2 of 3</dd>
            </div>
            <div>
              <dt>Ledger</dt>
              <dd>append-only</dd>
            </div>
          </dl>
        </div>

        <div className="vault" aria-hidden="true">
          <span className="vault__ring vault__ring--outer" />
          <span className="vault__ring vault__ring--inner" />
          <span className="vault__node vault__node--one" />
          <span className="vault__node vault__node--two" />
          <span className="vault__node vault__node--three" />
          <span className="vault__core">
            <ShieldIcon size={34} />
            <span className="vault__value">2-of-3</span>
            <span className="vault__label">quorum</span>
          </span>
        </div>
      </section>

      <section className="role-grid" aria-label="Consoles">
        <Link className="role-card" to="/tenant">
          <div className="role-card__top">
            <span className="tile tile--gold" aria-hidden="true">
              <KeyIcon />
            </span>
            <span className="role-card__index">01</span>
          </div>
          <h2 className="role-card__title">Tenant</h2>
          <p className="role-card__text">
            Pay rent with one signature and watch the deposit's state as it
            moves on chain.
          </p>
          <ul className="role-card__list">
            <li>
              <ReceiptIcon size={14} />
              Installment receipts, append-only
            </li>
            <li>
              <ShieldIcon size={14} />
              Deposit state, read from {DEPLOYMENT.network}
            </li>
          </ul>
          <span className="role-card__cta">
            Open tenant console
            <ArrowRightIcon />
          </span>
        </Link>

        <Link className="role-card" to="/landlord">
          <div className="role-card__top">
            <span className="tile tile--violet" aria-hidden="true">
              <ScaleIcon />
            </span>
            <span className="role-card__index">02</span>
          </div>
          <h2 className="role-card__title">Landlord</h2>
          <p className="role-card__text">
            See every lease that names you, and build the two-signature
            transaction that settles the deposit.
          </p>
          <ul className="role-card__list">
            <li>
              <ShieldIcon size={14} />
              Escrow and schedule in one index
            </li>
            <li>
              <KeyIcon size={14} />
              Unsigned CBOR for the second key
            </li>
          </ul>
          <span className="role-card__cta">
            Open landlord console
            <ArrowRightIcon />
          </span>
        </Link>
      </section>

      <section className="flow-section" aria-labelledby="flow-heading">
        <div className="flow-head">
          <div>
            <p className="eyebrow">The escrow</p>
            <p className="flow-lede">
              One script holds the deposit; one schedule records the rent.
              Both answer to the same two signatures.
            </p>
          </div>
          <h2 className="flow-title" id="flow-heading">
            Money moves only when the protocol says so.
          </h2>
        </div>
        <ol className="flow">
          <li className="flow__step">
            <span className="flow__index">01</span>
            <h3 className="flow__title">Deposit</h3>
            <p className="flow__text">
              The tenant locks the deposit at the escrow address. It is held by
              the script, not by a person.
            </p>
          </li>
          <li className="flow__step">
            <span className="flow__index">02</span>
            <h3 className="flow__title">Live</h3>
            <p className="flow__text">
              Rent is paid into a schedule that only appends. Receipts cannot
              be edited or removed.
            </p>
          </li>
          <li className="flow__step">
            <span className="flow__index">03</span>
            <h3 className="flow__title">Dispute</h3>
            <p className="flow__text">
              Either party can open a dispute without moving funds. The escrow
              changes state, not hands.
            </p>
          </li>
          <li className="flow__step">
            <span className="flow__index">04</span>
            <h3 className="flow__title">Settle</h3>
            <p className="flow__text">
              Release, refund, or the arbiter resolves. The protocol counts two
              signatures, always.
            </p>
          </li>
        </ol>
        <p className="flow-note">
          <FlagIcon size={14} />
          Split resolutions are out of scope by decision: one payout, one
          winner, so the arbiter can force an outcome.
        </p>
      </section>
    </div>
  )
}
