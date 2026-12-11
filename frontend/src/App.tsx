import { Link, Outlet } from 'react-router-dom'

// Shared app shell: top nav + the active route's content (Outlet). Routes
// themselves live in src/routes/ — see that directory for where D1.1/D1.2
// and D2.1/D2.2 build their screens.
function App() {
  return (
    <>
      <header className="app-header">
        <h1>RentChain</h1>
        <nav>
          <Link to="/">Home</Link>
          <Link to="/landlord">Landlord</Link>
          <Link to="/tenant">Tenant</Link>
        </nav>
      </header>
      <main>
        <Outlet />
      </main>
    </>
  )
}

export default App
