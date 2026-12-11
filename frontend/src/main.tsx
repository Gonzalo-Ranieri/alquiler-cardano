import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MeshProvider } from '@meshsdk/react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
// Mesh's modal chrome first, then the console's own tokens: the wallet picker
// is part of the product, and the console's styles must win over Mesh's base.
import '@meshsdk/react/styles.css'
import './index.css'
import App from './App.tsx'
import LandingPage from './routes/LandingPage.tsx'
import LandlordRoute from './routes/LandlordRoute.tsx'
import TenantRoute from './routes/TenantRoute.tsx'

// MeshProvider wraps the whole app once, here, so every route can call
// useWallet()/render <CardanoWallet /> without its own setup. This is the
// CIP-30 wallet-connect plumbing shared by D1.2 (landlord) and D2.2 (tenant).
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MeshProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<App />}>
            <Route index element={<LandingPage />} />
            <Route path="landlord" element={<LandlordRoute />} />
            <Route path="tenant" element={<TenantRoute />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </MeshProvider>
  </StrictMode>,
)
