import { Link, NavLink, Outlet } from 'react-router-dom'

import AddressChip from './components/AddressChip.tsx'
import InfoHint from './components/InfoHint.tsx'
import WalletConnect from './components/WalletConnect.tsx'
import { BrandMark } from './components/icons.tsx'
import { DEPLOYMENT } from './lib/deployment.ts'

// The product shell: brand, primary navigation, the network the app is bound
// to, the deposit contract's address, and the wallet. Every route renders
// inside it.
//
// The strip below the header is the only place every screen shares, so it
// carries no vocabulary a first-time reader would have to decode: the network
// says it is a test network, the address says "deposit contract", and the rule
// says what it means instead of naming the quorum's shape. The explanations
// live behind the hints, which read from the same glossary as the consoles.
//
// Routes live in src/routes/ — see that directory for D1.1/D1.2 and D2.1/D2.2.

function navClass({ isActive }: { isActive: boolean }) {
  return isActive ? 'site-nav__link is-active' : 'site-nav__link'
}

function App() {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <header className="site-header">
        <div className="site-header__inner">
          <Link className="brand" to="/" aria-label="RentChain home">
            <span className="brand__mark">
              <BrandMark size={24} />
            </span>
            <span className="brand__text">
              <span className="brand__name">RentChain</span>
              <span className="brand__sub">Cardano rental escrow</span>
            </span>
          </Link>

          <nav className="site-nav" aria-label="Primary">
            <NavLink to="/" end className={navClass}>
              Overview
            </NavLink>
            <NavLink to="/tenant" className={navClass}>
              Tenant
            </NavLink>
            <NavLink to="/landlord" className={navClass}>
              Landlord
            </NavLink>
          </nav>

          <div className="site-header__wallet">
            <WalletConnect />
          </div>
        </div>

        <div className="chain-strip">
          <div className="chain-strip__inner">
            <span className="net-chip">
              <span className="net-chip__dot" aria-hidden="true" />
              {DEPLOYMENT.network}
            </span>
            <InfoHint term="preprod" />

            <span className="chain-strip__divider" aria-hidden="true" />

            <AddressChip
              address={DEPLOYMENT.escrow.address}
              label="deposit contract"
              href={`https://${DEPLOYMENT.network}.cardanoscan.io/address/${DEPLOYMENT.escrow.address}`}
            />

            <span className="chain-strip__spacer" />

            <span className="chain-strip__meta">
              Two signatures settle a dispute
              <InfoHint term="quorum" />
            </span>
          </div>
        </div>
      </header>

      <main className="site-main shell" id="main" tabIndex={-1}>
        <Outlet />
      </main>

      <footer className="site-footer">
        <div className="shell site-footer__inner">
          <span className="site-footer__brand">
            <BrandMark size={14} />
            RentChain
          </span>
          <span>
            Built on Cardano {DEPLOYMENT.network} · the ledger is the record
          </span>
          <span
            className="site-footer__script"
            title={DEPLOYMENT.escrow.scriptHash}
          >
            script {DEPLOYMENT.escrow.scriptHash.slice(0, 10)}…
            {DEPLOYMENT.escrow.scriptHash.slice(-6)}
          </span>
        </div>
      </footer>
    </>
  )
}

export default App
