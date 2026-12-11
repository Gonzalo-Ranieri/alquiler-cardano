import { Link } from 'react-router-dom'

export default function LandingPage() {
  return (
    <div>
      <p>RentChain's shared frontend scaffold. Pick a side to continue:</p>
      <ul>
        <li>
          <Link to="/landlord">Landlord dashboard</Link> — D1.1/D1.2
        </li>
        <li>
          <Link to="/tenant">Tenant payment screen</Link> — D2.1/D2.2
        </li>
      </ul>
    </div>
  )
}
