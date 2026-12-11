import WalletConnect from '../components/WalletConnect.tsx'

// PLACEHOLDER ROUTE — build D2.1 (tenant payment screen content) and D2.2
// (tenant wallet connect) here. This file exists only so the real screens
// have a non-colliding place to land; nothing below is real feature logic.
export default function TenantRoute() {
  return (
    <div>
      <h2>Tenant payment screen</h2>
      <p>D2.1/D2.2 build here — tenant payment screen + tenant wallet connect.</p>

      <WalletConnect />

      <div className="placeholder-box">
        <p>Placeholder for D2.1: payment screen content (pay rent, view schedule, dispute, etc.)</p>
      </div>
    </div>
  )
}
