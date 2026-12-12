# martin-audit-findings

## Context (plan writes, others reuse)
- repos: `. ` -> `Gonzalo-Ranieri/alquiler-cardano` (single repo)
- base: `staging` (source: the audit ran against it; the fixes fork from it)
- branch: `fix/audit-findings`
- pr: https://github.com/Gonzalo-Ranieri/alquiler-cardano/pull/22
- spec: the audit report (five product findings, five implementation findings)

## Gates (verify writes, pr reuses)
- build: `just build` (source: root `Justfile`)
- test: `just test` (source: root `Justfile`; ephemeral devnet + frontend)
- lint: `npx oxlint` in `frontend/` (source: `frontend/package.json`)
- coverage: none (`@vitest/coverage-v8` not installed)

## Skills
- work: `test-driven-development` (the seed fallback was added with its tests kept green)
- verify: `ponytail-review` (Gate B), `verification-before-completion`
- reused: nothing on-chain beyond a doc comment

## Design
- **The indexer's inputs are authoritative; `VITE_PAYMENT_SEED` is the fallback.** Yaci's
  `fetchTxInfo` returns no inputs, so the resolver had nothing to derive from. The fallback only
  applies when the derived list is empty — never ahead of real inputs, or it would resolve the
  wrong schedule when both exist.
- **Script hashes and addresses stay fixed; only "where to look" is overridable.** A frontend that
  builds a different script address than the chain runs is how funds get locked where nobody can
  spend them.

## Evidence (verify writes, pr pastes verbatim)
- screenshots: none new (the copy changes are text; the flow was exercised live)
- live app: `http://localhost:5301/` against a locally seeded devnet
- exercised: `/tenant` reads the deposit **and** the schedule (the schedule is what the seed
  fallback fixed); `/landlord` reads one lease; `/` shows the corrected copy. No error summary,
  no console errors.
- `fetchTxInfoHasInputs: false` — measured on the devnet, which is the bug the fallback covers
- coverage: SKIPPED, no tooling
- diff-hash verified: `b5a6e4079efb750db9228a6099b054ed4f108d6b` @ 2026-12-12
- manual LGTM: pending

## Gate evidence (this session, after the last edit)

```
just build  -> Summary 0 errors, 0 warnings · Bundled 10 validators · frontend built in 9.14s
just test   -> 109 Aiken checks · 9 files/51 tests (devnet real) · 4 files/20 tests
               All tests passed
npx oxlint  -> exit 0
```

## Gate B — laziness pass

```
LAZINESS GATE
  cut: 0
  uncut: 0
  deferred from stage 1: 0
net: 0 lines
```

Checked rather than assumed: every new env var has exactly one consumer and one reader
(`CREATE_TX_HASHES` 4 files, the three `VITE_` vars 1 each); no `DEPLOYMENT.*.createTxHash`
use survives outside the fallback inside `CREATE_TX_HASHES` itself; no `TODO`, `console.log` or
`debugger` in the added lines.

## Claims checked against the code (not just written)

- `spec/escrow.md` says `readEscrowState` returns the first datum-carrying UTxO:
  `escrow.ts:450` does `utxos.find((c) => c.output.plutusData !== undefined)`. True.
- It contrasts that with the payment reader, which it says tells schedules apart and throws on
  more than one: `payment.ts:461-469` filters by `threadUnit` and throws
  "more than one state UTxO carries the schedule token". True.
- `deposit_escrow.ak`'s new module doc says `StartDispute` freezes the deposit and
  `ResolveDispute` settles with two of three: matches `validate_start_dispute` and
  `validate_resolve`.

## Handoff (each stage sets)
- stage: verified-with-open-checklist
- next: Juan runs the manual checklist. Until then the PR carries the manual-check banner.
