import { Link } from 'react-router-dom'

import InfoHint from '../components/InfoHint.tsx'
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
            <InfoHint term="preprod" />
            Cardano rental escrow
          </p>
          <h1 className="hero__title">
            Rent that
            <br />
            proves itself<span className="hero__dot">.</span>
          </h1>
          <p className="hero__lede">
            A security deposit locked by a contract, not a person. A rent
            history that only grows. Two of three signatures settle a dispute —
            tenant, landlord, arbiter — and nobody in the middle holds the money.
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
              <dt>Signatures</dt>
              <dd>
                2 of 3
                <InfoHint term="quorum" />
              </dd>
            </div>
            <div>
              <dt>Receipts</dt>
              <dd>permanent</dd>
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
            <span className="vault__label">must sign</span>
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
            Pay rent with one signature and follow the deposit's state, live
            from Cardano.
          </p>
          <ul className="role-card__list">
            <li>
              <ReceiptIcon size={14} />
              Rent receipts, permanent once written
            </li>
            <li>
              <ShieldIcon size={14} />
              Deposit state, live from {DEPLOYMENT.network}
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
            See the deposit and the rent schedule this deployment names you on,
            and prepare the two-signature transaction that settles the deposit.
          </p>
          <ul className="role-card__list">
            <li>
              <ShieldIcon size={14} />
              Deposit and rent schedule in one place
            </li>
            <li>
              <KeyIcon size={14} />
              A transaction the other party co-signs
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
            <p className="eyebrow">The contract</p>
            <p className="flow-lede">
              One contract holds the deposit; one schedule records the rent.
              Neither can be changed by a single person.
            </p>
          </div>
          <h2 className="flow-title" id="flow-heading">
            Money moves only when the rules say so.
          </h2>
        </div>
        <ol className="flow">
          <li className="flow__step">
            <span className="flow__index">01</span>
            <h3 className="flow__title">Deposit</h3>
            <p className="flow__text">
              The tenant locks the deposit in the contract. It is held by code,
              not by a person.
            </p>
          </li>
          <li className="flow__step">
            <span className="flow__index">02</span>
            <h3 className="flow__title">Live</h3>
            <p className="flow__text">
              Each payment is added to a schedule that only grows. Receipts
              cannot be edited or removed.
            </p>
          </li>
          <li className="flow__step">
            <span className="flow__index">03</span>
            <h3 className="flow__title">Dispute</h3>
            <p className="flow__text">
              Either party can open a dispute without moving funds. The deposit
              stays where it is.
            </p>
          </li>
          <li className="flow__step">
            <span className="flow__index">04</span>
            <h3 className="flow__title">Settle</h3>
            <p className="flow__text">
              Release, refund, or the arbiter decides. The contract checks the
              signatures before money moves.
            </p>
          </li>
        </ol>
        <p className="flow-note">
          <FlagIcon size={14} />
          There is no split payout: the deposit goes to one side. That is what
          lets the arbiter settle a tie at all.
        </p>
      </section>
    </div>
  )
}
