# Documentation index

Start with [`status.md`](status.md): it is the single source of truth for what
ships, what is verified, and what is still open. Everything else here is a
record of how a lane got to that point.

## Current

| Document | What it answers |
|---|---|
| [`status.md`](status.md) | What works, what is missing, how to finish it. **Read this first.** |
| [`deploy-vercel.md`](deploy-vercel.md) | Publishing the console as a static site: settings, env vars, the blueprint copy, CORS. |
| [`pitch.md`](pitch.md) · [`pitch.pdf`](pitch.pdf) | The business case, the numbers, and the honest limitations. |
| [`d3a-preprod-deploy.md`](d3a-preprod-deploy.md) | How the preprod deployment was prepared and verified, and how to reproduce it. |

## Records of a lane (historical)

These describe a moment in time. They are kept because they explain *why*
something is the way it is, but they are not a statement of the current state —
`status.md` is.

| Document | Moment |
|---|---|
| [`handoff-b3-dispute.md`](handoff-b3-dispute.md) | The dispute flow landing on `staging`. Reference for the 2-of-3 rules. |
| [`handoff-d3b-preprod.md`](handoff-d3b-preprod.md) | The preprod evidence lane and the transactions it could not sign. |
| [`gonza-read.md`](gonza-read.md) | The handoff between the two lanes at the start of Phase 4. |
| [`plan-b-fresh-lease.md`](plan-b-fresh-lease.md) | The fallback lease for the case where the tenant key never turned up. Not the path in use. |

## Outside `docs/`

| Document | What it covers |
|---|---|
| [`../README.md`](../README.md) | Setup, commands, architecture, preprod addresses and policy ids. |
| [`../spec/`](../spec/) | The protocol specification: actors, validators, transactions, invariants. |
| [`../CONTRIBUTING.md`](../CONTRIBUTING.md) | Branch workflow. |
| [`../AGENTS.md`](../AGENTS.md) | The interface contract between components, and the gotchas. |
