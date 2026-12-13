# Deploy the frontend (Vercel)

The console is a **static single-page app**. There is no backend: chain reads go
from the browser to the provider (Demeter's Blockfrost-compatible API), and
signatures come from the user's CIP-30 wallet. Any static host works; this
document covers Vercel because it is the one we used.

## Why this is not a one-click import

Three things about the repo shape the configuration. All three are handled by
`vercel.json` at the repository root; this section explains what it does, so the
next person can debug it instead of guessing.

### 1. The frontend depends on the sibling package

`frontend/package.json` declares `"alquiler-cardano-off-chain": "file:../off-chain"`.
If the Vercel project's **Root Directory** is set to `frontend`, that path does
not exist inside the build sandbox and `npm ci` fails.

**Root Directory must be the repository root.** `vercel.json` then installs and
builds both packages in order:

```bash
mkdir -p blueprint && cp deploy/plutus.json blueprint/plutus.json
npm ci --prefix off-chain && npm run build --prefix off-chain
npm ci --prefix frontend  && npm run build --prefix frontend
```

`outputDirectory` is `frontend/dist`.

### 2. The off-chain package has to be built before the frontend resolves it

The package's entry points are compiled JavaScript in `off-chain/dist`, and its
`prebuild` hook inlines the CIP-57 blueprint into a generated module. Building
the frontend against an unbuilt `off-chain` produces a bundle that fails at
runtime, not at build time — the worst kind.

### 3. The blueprint is a gitignored build artifact

`blueprint/plutus.json` is produced by `aiken build` and is not committed. Vercel
has no Aiken toolchain, so the deployed build would bundle a **null** blueprint
and the app would throw *"No blueprint bundled"* in the browser.

The committed copy at `deploy/plutus.json` is what the Vercel build installs as
`blueprint/plutus.json`. Refresh it whenever a validator changes:

```bash
just build && deploy/sync-blueprint.sh
git add deploy/plutus.json && git commit -m "chore: refresh the deployed blueprint"
```

### Routing

React Router serves `/tenant`, `/landlord` and `/`. Without a rewrite, a direct
visit or a refresh returns 404. `vercel.json` rewrites everything to
`/index.html`; real files still win, so the assets are served normally.

## Environment variables

Set these in the Vercel project (Settings → Environment Variables) for
**Production** and **Preview**:

| Name | Value | Notes |
|---|---|---|
| `VITE_CARDANO_NETWORK` | `preprod` | Must match the deployment the console names. |
| `VITE_DEMETER_API_KEY` | your Demeter key | Read from `https://demeter.run`. |

**`VITE_DEMETER_API_KEY` ships in the client bundle.** Vite inlines every
`VITE_`-prefixed variable, so anyone who loads the page can read it. That is a
known, accepted shortcut for the hackathon demo (documented in
`frontend/.env.example`); a production deployment should proxy chain reads
through a backend that holds the key server-side.

Do **not** put a mnemonic, a signing key or the root `.env` in the frontend.

## Deploying

### Option A — connect the repository

1. Import the repository in Vercel.
2. **Root Directory:** the repository root (not `frontend`).
3. Framework preset: **Other** (Vercel reads `vercel.json`).
4. Add the environment variables above.
5. Deploy.

### Option B — build locally and upload the output

Useful when you want to publish exactly what you verified, without depending on
the host's toolchain:

```bash
just build
cd frontend && npm run build
npx vercel deploy --prebuilt
```

(or drag `frontend/dist` into the Vercel dashboard).

## Verify the deployment

1. Open `/tenant` and `/landlord` directly, then refresh — both must render, not
   404.
2. Open the browser console: there must be **no CORS errors** on the provider
   requests. This is the one failure mode that would require a proxy.
3. Connect a wallet on preprod and confirm the screens read the deployed escrow
   and schedule (the values in `frontend/src/lib/deployment.ts`).
4. Check the network tab: the provider calls should be the only outbound
   traffic.

## What the deployment does not do

- **No lease creation.** The console reads and acts on the deployed escrow and
  schedule. `createDeposit` and `createSchedule` exist and are tested, but no
  screen calls them — the demo deployment is single-lease by design. Say so
  before a judge finds it.
- **No submit step for a two-signature transaction.** The console builds and
  partially signs; the second signer adds their signature in their own wallet
  and submits the blob. There is no hosted endpoint for that last step.
