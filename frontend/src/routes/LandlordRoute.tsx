import { useEffect, useState } from 'react'
import WalletConnect from '../components/WalletConnect.tsx'
import {
  offChainSmokeTest,
  type OffChainSmokeTestResult,
} from '../lib/offChainSmokeTest.ts'

// PLACEHOLDER ROUTE — build D1.1 (landlord dashboard content) and D1.2
// (owner wallet connect / escrow state display) here. This file exists only
// so the real screens have a non-colliding place to land; nothing below is
// real feature logic.
export default function LandlordRoute() {
  const [smokeTest, setSmokeTest] = useState<OffChainSmokeTestResult | null>(
    null,
  )

  useEffect(() => {
    // Proves the "alquiler-cardano-off-chain" import path resolves in a
    // browser bundle — see src/lib/offChainSmokeTest.ts.
    const result = offChainSmokeTest()
    console.log('[off-chain smoke test]', result)
    setSmokeTest(result)
  }, [])

  return (
    <div>
      <h2>Landlord dashboard</h2>
      <p>D1.1/D1.2 build here — landlord dashboard + owner wallet connect.</p>

      <WalletConnect />

      <div className="placeholder-box">
        <p>Placeholder for D1.1: dashboard content (escrow status, rent schedule, arrears, etc.)</p>
        {smokeTest && (
          <p>
            off-chain import smoke test: <code>{smokeTest.depositEscrowContractName}</code> /{' '}
            <code>{smokeTest.paymentContractName}</code> resolved (language version{' '}
            <code>{smokeTest.languageVersion}</code>).
          </p>
        )}
      </div>
    </div>
  )
}
