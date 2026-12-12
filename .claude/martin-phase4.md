# martin-phase4

## Context (plan writes, others reuse)
- repos: `.` -> `Gonzalo-Ranieri/alquiler-cardano` (single repo)
- base: `staging` @ `62ec0bd` (source: the brief for this phase; `CONTRIBUTING.md` keeps features off `master`)
- branch: `chore/phase4-gate-and-docs` (forked from `staging` @ `62ec0bd`)
- pr: https://github.com/Gonzalo-Ranieri/alquiler-cardano/pull/19
- spec: the hackathon's Requirements Specification (Phase 4: D1.1/D1.2/D2.1/D2.2/D3a/D3b)

## Gates (verify writes, pr reuses)
- build: `just build` (source: root `Justfile`; aggregates on-chain, off-chain and frontend)
- test: `just test` (source: root `Justfile`; includes the ephemeral devnet and the frontend suite)
- lint: `npx oxlint` in `frontend/` (source: `frontend/package.json` — the only linter in the tree)
- coverage: none (no coverage script, `@vitest/coverage-v8` is not installed)

## Skills (each stage appends delta only)
- work: `ui-ux-pro-max` (design direction, token/contrast guidance, empty/loading/error patterns,
  React list keys), `test-driven-development` (the landing of each screen kept its tests green)
- verify: `ponytail-review` (Gate B, this stage's sole ownership), `verification-before-completion`
- reused: nothing on-chain changed in this branch, so no `*-patterns` skill was reloaded

## Design (plan writes, work/verify/pr check against)
- **Build & export is the write flow** for any escrow action, because those actions need two
  signatures and the quorum counts required signers. Written into `spec/dispute.md` in the same
  commit as the UI.
- **The role is decided by payment key hash**, not by address string: the datum carries an address
  without a stake credential and the wallet hands back a base address, so the strings differ even
  when it is the same wallet.
- **Every state is word + colour**, never colour alone.
- deferred: light mode (dark-only, by decision); code-splitting the 17 MB Mesh bundle.

## Evidence (verify writes, pr pastes verbatim)
- screenshots: `/tmp/opencode/rentchain-shots/`
  - `before-tenant.png` — the placeholder screen before this branch
  - `final-tenant-1440.png` — rent schedule + receipt history + deposit card
  - `final-landlord-1440.png` — lease index + escrow controls + receipts
  - `final-landing-1440.png` — the landing
  - `final-landing-375.png`, `tenant-375-full-table-final.png` — mobile, no page-level horizontal scroll
  - `tenant-wrong-wallet.png`, `tenant-no-wallet.png`, `tenant-loading.png`, `real-5174-tenant-error.png` — the states
  - `focus-primary.png` — visible focus ring
- live app: `http://localhost:5174/` (Vite dev server on this branch; 5173 belongs to another project)
- localisation: none — the product is English-only, there is no locale catalog to keep in step
- diff-hash verified: `e271f1179f2dc624cfc22020eb02d74b9d5a7531` @ 2026-12-11
- manual LGTM: pending

## Typography and clarity pass (added after the first verify)

Two lanes landed on top of the verified branch, each in its own worktree so
they could not collide: `feat/ui-iosevka` sets chain data (amounts, hashes,
timestamps, the exported transaction) in Iosevka, self-hosted as two subset
woff2 files totalling 48 KB -- against 984 KB per weight for the published
package, and 106 KB of Fira Code that leaves Google Fonts. `feat/ui-clarity`
adds a 20-term glossary, an accessible tooltip (focus, `aria-describedby`,
Escape, and a touch path), and rewrites the densest copy.

It also corrected a factual error in the old copy: "every action here needs
two signatures" was false. Opening a dispute takes one signature, and so does
a refund after the deadline. The screens now say which case is which, backed
by `spec/dispute.md` and the builders.

## Gate evidence (this session, after the last edit)

```
just build   ->  Summary 0 errors, 0 warnings
                 Bundled 10 validators from blueprint.
                 frontend: built in 6.78s
                 Build complete

just test    ->  on-chain: Summary 109 checks, 0 errors, 0 warnings
                 off-chain: Test Files 3 passed | 6 skipped (9)  Tests 39 passed | 12 skipped (51)
                 frontend:  Test Files 4 passed (4)              Tests 19 passed (19)
                 devnet:    Test Files 9 passed (9)              Tests 51 passed (51)
                 All tests passed
                 (re-run after both UI lanes merged: same result, frontend now 20 tests)

npx oxlint   ->  exit 0, no warnings
```

## Gate B — laziness pass (sole owner)

```
LAZINESS GATE
  cut: 0
  uncut: 0
  deferred from stage 1: 0
net: 0 lines
```

What was checked rather than assumed:

- every new component has a consumer (`AddressChip`, `Amount`, `CopyButton`, `DownloadButton`,
  `EmptyState`, `ErrorSummary`, `LoadingState`, `Notice`, `PageHeader`, `RoleChip`, `StatusBadge`
  — none is a component with no caller);
- every new `lib/` module has a consumer (`chain` 5, `contracts` 4, `deployment` 5, `errors` 2,
  `format` 4, `paymentSchedule` via `useLeaseData`, `useAsync` via `useLeaseData`,
  `useClipboard` 2, `useLeaseData` 2, `wallet` via `useLeaseData`);
- no `TODO`/`FIXME`/`console.log` in production code;
- the four new dev dependencies are all build- or test-necessary: `@testing-library/react` +
  `@testing-library/dom` + `jsdom` make a view test possible at all, and
  `vite-plugin-node-polyfills` is what makes the app run in a browser (without it the page is
  blank — see Findings);
- the devnet harness changes remove work rather than add it: one funding helper replaces five
  copies of a raw `addressTopup` call.

`cut` was 0, so `karpathy-guidelines` and `code-simplifier` were not run.

## Findings (carried to the PR, not fixed here)

| # | Finding | Why it stays |
|---|---|---|
| 1 | The frontend bundle is 17.3 MB (7.9 MB gzip) because `@meshsdk/react` pulls `@utxos/sdk`, which inlines a 4.1 MB WASM blob. | Code-splitting is a stack decision, not a phase-4 fix. Trigger: a performance pass, or a demo over a slow link. |
| 2 | `VITE_DEMETER_API_KEY` is exposed to anyone who loads the page. | Documented simplification for a testnet demo; a real deployment needs a proxy. Trigger: anything past the demo. |
| 3 | The wallet button needs `.wallet-connect .wallet-connect__action button` specificity to win over Mesh's own class. | A `@meshsdk/react` upgrade can break it. Trigger: bump of that package. |
| 4 | Two frontend tests match on the `.amount` class because the amount renders as value + unit in separate spans. | Renaming the class breaks them. Trigger: refactor of `Amount`. |
| 5 | The devnet gate timed out twice in five runs on this machine (180 s, a different test each time). | Resource pressure (devnet JVM + node + Vite + browser on 19 GB), not a code failure. Trigger: a clean machine or CI. **This is why the gate is reported as observed, not as stable.** |

## Handoff (each stage sets)
- stage: verified-with-open-checklist
- next: Juan runs the manual checklist below. Until he does, `martin-pr` carries the
  `UNVERIFIED — manual check pending` banner rather than claiming verification.
