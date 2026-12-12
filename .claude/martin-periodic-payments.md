# martin-periodic-payments

## Context (plan writes, others reuse)
- repos: `.` -> `Gonzalo-Ranieri/alquiler-cardano` (single repo)
- base: `staging` @ `7d8fe1b` (source: `CONTRIBUTING.md` — feature branches fork from `staging`; user confirmed "PRs a staging, no a master")
- branch: `feat/b2.2-payment-validator` (contains B2.1 + B2.2/B2.3 + C2.1/C2.2/C2.3 + devnet fixes + review fixes; stacked)
- spec: conversation + the requirements spec; protocol spec in `spec/payment.md`
- shipped to: `staging` @ `d0517b2` (merge commit of PR #5). `master` untouched by this lane.

## Gates (verify writes, pr reuses)
- build: `just build` (source: root `Justfile`)
- test: `just test` (source: root `Justfile`; includes the ephemeral devnet)
- lint: none configured
- coverage: none configured
- close re-ran `just build` and `just test` on the delivery environment (`staging` @ `d0517b2`), not on the PR branch — see `## Evidence`.

## Skills (each stage appends delta only)
- plan: `ponytail`, `security-and-hardening`, `planning-and-task-breakdown`, `codebase-design`
- work: `+test-driven-development`, `+incremental-implementation`
- verify: `+ponytail-review` (Gate B), re-run after the review-fix drift
- pr: 6 review agents (`code-reviewer`, `typescript-reviewer`, `security-reviewer`, `pr-test-analyzer`, `silent-failure-hunter`, `type-design-analyzer`)
- close: `martin-close` (no source file was touched in this stage, so no code skill was needed)

## Design (plan writes, work/verify/pr check against)
- `paid_at` travels in `RegisterPayment`; the validity range must be finite and at most 10 minutes wide.
- Tenant authorisation = the tx spends an input owned by the tenant's key (`extra_signatories` is empty during Mesh local evaluation).
- Rent outputs are tagged with the schedule's own `OutputReference` (inline datum); the validator sums only tagged outputs (anti double-satisfaction).
- The successor state value must cover the spent value (`CheckArrears` is permissionless).
- The mint policy validates the initial datum: `amount > 0`, `period > 0`, empty history, `arrears = False`, public-key tenant.
- The off-chain `addressData` is hand-encoded (`Some(Inline(Credential))`), because Mesh mishandles script stake credentials. `decodeDatum` returns the full `PaymentDatum` (tenant/landlord); `registerPayment` defaults the payee to the datum and checks an explicit option.
- `createSchedule` validates tenant pubkey, positive amount/period, safe integers, asset pair/hex, and rejects `payments`/`arrears` in terms.
- Deferred: per-payment receipt NFT, `CloseSchedule`, grace period, shared `blueprint.ts`, indexer history, discriminated `PaymentAsset`, explicit `PaymentTerms`/typed redeemer, `Payment.index` removal.

### Confirmed at close (2026-12-10, on `staging` @ `d0517b2` — not re-litigated)
1. `paid_at` travels in the `RegisterPayment` redeemer; the tx validity window is finite and at most 10 minutes wide (`max_window_ms = 600_000` in `on-chain/lib/payment_types.ak`; the off-chain builder uses a narrower `TX_VALIDITY_MS = 2 * 60_000`).
2. Tenant authorisation = the transaction spends an input owned by the tenant's key. `extra_signatories` was rejected because Mesh evaluates locally *before* signing, so that list is empty at evaluation time.
3. The rent is tagged with the schedule's own `OutputReference`; the validator sums only tagged outputs (anti double-satisfaction).
4. The state value is preserved (`value_covers`): `CheckArrears` is permissionless and must not be able to drain the state UTxO.
5. Creation is validated in the mint policy *and* in `createSchedule` (amount/period > 0, tenant with a public key, empty history, `arrears = False`).
6. The landlord is decoded from the datum; an explicit override is validated against it (`registerPayment` throws when it differs).
7. The Aiken `Address` is hand-encoded as `Some(Inline(Credential))`, because Mesh breaks the stake credential of a script address.
8. The rent asset is configurable (lovelace or a native asset), validated at creation.

### Revisited after close (2026-12-10 — by the B3 plan, not by a code change)

Decision 2 above stands as the *shipped* behaviour of the payment validator, but
its **stated rationale is now known to be incomplete**, and that matters for the
work that has not started yet (C1.2's release/refund builders, and B3's
off-chain builder).

The B3 plan verified against a live devnet that the emptiness of
`extra_signatories` during Mesh's local evaluation is **a builder deficiency,
not a ledger limit**: the transaction body simply had to declare
`required_signers` (Mesh's `guard.pubKey(...)` writes
`body.required_signers` before evaluation). With the guard declared, the local
evaluator sees the required signers *and* the ledger enforces the witnesses;
without it, the build fails with an empty `extra_signatories`.

Consequences:

- The payment validator's "spend an input owned by the tenant's key" rule stays
  as shipped — it is correct, and it is also the cheaper of the two options for
  a single payer.
- But it is no longer the *only* option, and the reason recorded in decision 2
  should not be read as "Mesh cannot express a required signer".
- Anything that needs **two or more** parties to sign one transaction (C1.2's
  release/refund, B3's 2-of-3 resolution) must declare the signers with
  `guard.pubKey` — spending an input per party would force every party to
  hold ADA and would turn "arbitrate" into "pay".

See `.claude/martin-b3-dispute.md` (risk R5) for the same defect in the
unmerged C1.2 builders.

## Work delta
- on-chain: `on-chain/lib/payment_types.ak`, `payment_helpers.ak`, `validators/payment.ak`, `aiken.lock` (41 tests total; 36 payment).
- off-chain: `off-chain/src/payment.ts`, `payment.test.ts` (11), `payment.integration.test.ts`, `payment.api.integration.test.ts`, `vitest.config.ts`, `src/index.ts`.
- spec: `spec/payment.md`, `spec/README.md`.
- devnet: `devnet/scripts/devnet-test.sh` readiness timeout 150s -> 600s.
- not committed: `blueprint/plutus.json`/`on-chain/plutus.json` (build artifacts).
- state: `.claude/` is now tracked, alongside the B3 plan's own state file
  (`.claude/martin-b3-dispute.md`). The repo tracked no state file before; both
  lanes' memory now travels with the repo.

## Evidence (verify writes, pr pastes verbatim)
- `just build` -> on-chain 0e/0w, 8 validators bundled, `✓ Build complete`.
- `just test-on-chain` -> 75 checks, 0 errors, 0 warnings (payment + gift-card + escrow after the rebase).
- `just test-off-chain` -> 13 passed, 3 integration skipped (no devnet).
- `just test` -> `✓ All tests passed`; 6 test files / 17 tests against an ephemeral Yaci devnet + smoke test (includes escrow C1.1).
- API devnet suite: seed-specific scripts, missing state -> undefined, wrong landlord rejected (API), too early rejected (API), wrong payer rejected (on-chain), non-state UTxO rejected (API), happy payment with exact ADA delta, native-asset mint+pay with exact landlord delta, overdue + CheckArrears.
- Review fixes verified: Aiken 41/41; devnet 16/16 after the H1/H2/creation/address changes.
- LAZINESS-B: cut 0 / uncut 1 (DAMP devnet helpers duplicated) / deferred from stage 1: 0.
- diff-hash verified: `8d947a94d520af2d65dd26ffb22f74bcdfff9b7c` @ 2026-12-10 (rebased on `staging` @ `d7cc6e2`; `just test` green with escrow C1.1 included).
- manual LGTM: pending.

### Close evidence — post-merge, on the delivery environment (`staging` @ `d0517b2`, 2026-12-10)
Environment: `staging` @ `d0517b2` (`git log --oneline -1`), clean checkout of the merge commit, `PATH=$HOME/.aiken/bin:$PATH` (aiken v1.1.24), just 1.59.0, node v24.21.0. Commands run from the repo root.

`just build` (verbatim):
```
▶ on-chain · building · Aiken
    Compiling alquiler-cardano/on-chain 0.0.0 (.)
    Compiling aiken-lang/stdlib v4.0.0 (./build/packages/aiken-lang-stdlib)
   Generating project's blueprint (./plutus.json)
      Summary 0 errors, 0 warnings
▶ off-chain · building · MeshJS

up to date in 6s
Bundled 10 validators from blueprint.
✓ Build complete
```

`just test` (verbatim, trimmed of the per-check Aiken JSON dump):
```
▶ on-chain · building · Aiken
      Summary 0 errors, 0 warnings
▶ on-chain · testing · Aiken
      Summary 75 checks, 0 errors, 0 warnings
▶ off-chain · testing · MeshJS
Bundled 10 validators from blueprint.

 RUN  v2.1.9 /home/jmcanguillen/laburo/alquiler-cardano/off-chain

 ↓ src/payment.api.integration.test.ts (1 test | 1 skipped)
 ✓ src/payment.test.ts (11 tests) 559ms
 ↓ src/escrow.integration.test.ts (1 test | 1 skipped)
 ↓ src/payment.integration.test.ts (1 test | 1 skipped)
 ↓ src/contract.integration.test.ts (1 test | 1 skipped)
 ✓ src/contract.test.ts (2 tests) 105ms

 Test Files  2 passed | 4 skipped (6)
      Tests  13 passed | 4 skipped (17)
▶ devnet · integration test · Yaci DevKit
Starting ephemeral Yaci devnet (logs: .yaci-devnet.log) ...
Waiting for the devnet node, indexer and faucet (up to 600s) ...
Testing Yaci devnet.
✓ Indexer serving the chain (latest block: hash=7460eb911afa364c445d05e8f56dbb3ad177aa4a947c6b9a1b10fc57414e359b, height=46, slot=1839).
✓ Blueprint loaded: 10 validator(s) ready to deploy against the devnet.

Devnet integration smoke test passed.
Running off-chain integration tests against the devnet ...
Bundled 10 validators from blueprint.

 ✓ src/payment.api.integration.test.ts (1 test) 16360ms
   ✓ PaymentContract API on a Yaci devnet > enforces the guards and moves a native asset 16357ms
 ✓ src/payment.test.ts (11 tests) 642ms
 ✓ src/escrow.integration.test.ts (1 test) 3864ms
   ✓ Deposit-escrow create-deposit tx on a Yaci devnet > locks the deposit at the deposit_escrow script address with a valid EscrowDatum 3861ms
 ✓ src/payment.integration.test.ts (1 test) 12250ms
   ✓ periodic payments on a Yaci devnet > creates a schedule, registers a payment, and flags arrears 12247ms
 ✓ src/contract.integration.test.ts (1 test) 6528ms
   ✓ GiftCard round-trip on a Yaci devnet > mints + locks a gift card, then redeems it 6525ms
 ✓ src/contract.test.ts (2 tests) 152ms

 Test Files  6 passed (6)
      Tests  17 passed (17)
Tearing down the ephemeral devnet ...
  ✓  All tests passed
```
Exit code: `0`.

Reading of the counters:
- Aiken: **75 checks, 0 errors, 0 warnings** (payment + escrow + gift-card).
- Blueprint: **10 validators** bundled (both the off-chain build and the devnet smoke test agree).
- Off-chain: **6 test files / 17 tests**, all passing against the ephemeral Yaci devnet. The first off-chain pass (`13 passed | 4 skipped`) is the unit-only run, before the devnet is up; the devnet pass re-runs the same 6 files and is the one that carries the integration evidence.
- `.env` was **not** modified by the run (the ephemeral devnet overrides `INDEXER_URL` on the child process instead of writing the seam).

Diff-hash verified (close): `d0517b2e8805db01fc65b5810d34deb2b7ac438c` @ 2026-12-10 — the merge commit on `staging`, i.e. the code as shipped, not the PR head.

## PR review findings (residual, for the PR body)
- MEDIUM: `PaymentAsset` is two strings (runtime lovelace/hex validation added; discriminated union is a follow-up).
- MEDIUM: `PaymentTerms` is `Omit` (runtime guard added; explicit type + smart constructor is a follow-up).
- MEDIUM: redeemer tags are hardcoded (typed union + tag assertion follow-up).
- MEDIUM: `PaymentScripts` data clump (state UTxO address/unit guard added; opaque class follow-up).
- LOW: `Payment.index`/`due`/`amount` redundancy (receipt fields, kept); `StartDispute` kept per B2.1 AC; `inArrears` convenience field; `readState` undefined semantics; history growth/CloseSchedule; mint policy cannot pin the output address (creator self-harm); test files excluded from `tsc`; duplicated devnet helpers.

### Close disposition (2026-12-10)
- The 4 MEDIUM findings are **accepted as deferred**, each with a named trigger (see `## Deferred`). They are not fixed and not silently dropped: the same list lives in `PROYECTO.md` §14 ("Deudas técnicas registradas (con trigger)").
- The LOW findings are **accepted as-is** for the hackathon MVP (the `StartDispute` placeholder is scoped to B3 by design, not an oversight).
- No GitHub issue was opened for them: the repo has no issue tracker in use yet (`gh issue list` returns nothing) and this session is write-restricted to files. Tracking lives in this state file + `PROYECTO.md` §14.

## Deferred (with trigger)
Each entry is a decision someone can act on, not a wish: it names the trigger that changes the answer.

1. **Per-payment receipt NFT** — trigger: if a receipt NFT is added and the history has to be verifiable as a first-class primitive instead of only inside the datum.
2. **`CloseSchedule`** (the min-ADA of the state UTxO stays stranded when the lease ends) — trigger: if the lease has to end cleanly on-chain.
3. **Grace period before flagging arrears** — trigger: if automatic penalty/late fee is added.
4. **Shared `blueprint.ts` between lanes** — trigger: when maintaining two blueprint loaders starts to hurt.
5. **History read from an indexer instead of the datum** (the datum history grows without bound) — trigger: if a schedule passes ~50 payments (transaction size limit).
6. **Discriminated `PaymentAsset`** — trigger: if a third asset type appears, or a validation bug shows up.
7. **Typed redeemer** (the redeemer tags are hardcoded) — trigger: if B3 adds a new redeemer.
8. **Explicit `PaymentTerms`** (today it is `Omit<...>`) — trigger: if a field is added to the datum.
9. **`PaymentScripts` as an opaque class** (today a data clump) — trigger: if a third consumer needs the scripts.
10. **`Payment.index` redundant with the list position** — trigger: if a receipt NFT is added.
11. **One branch per ticket** — the PR carried 12 stacked commits on `feat/b2.2-payment-validator`, against the "one branch per ticket" rule in `CONTRIBUTING.md` §3. The exception was declared in the PR body's "Open questions", but the rule itself was not met. Trigger: the next PR that would stack more than one ticket on a branch — raise it before opening the PR, not after.
- Carried over from `PROYECTO.md` §14 (not part of the plan's deferred list): **integration tests run sequentially because of the faucet** — trigger: if the devnet suite is ever parallelised.

## Known debt for B3
- `StartDispute` is a **rejected placeholder** in both validators: `on-chain/validators/payment.ak` (`StartDispute -> fail`) and `on-chain/validators/deposit_escrow.ak` (`StartDispute -> False`). It was kept deliberately, per the B2.1 acceptance criteria and `spec/payment.md` ("Always rejected. Placeholder for ticket B3").
- Consequence: the `InDispute` deposit state is a **dead end**. No redeemer transitions the escrow datum into `InDispute` and none moves it out, so the deposit that a dispute would strand is currently unreachable *and* unresolvable.
- This is B3's work, not a B2 defect. Trigger: B3 opens — implement the 2-of-3 dispute resolution and wire the `InDispute` transition, then re-open `spec/escrow.md` and `spec/payment.md`.

## Handoff (each stage sets)
- stage: closed
- pr: https://github.com/Gonzalo-Ranieri/alquiler-cardano/pull/5 — **MERGED** at `2026-12-10T20:09:49Z`; base `staging` @ `d7cc6e2`, head `feat/b2.2-payment-validator` @ `8d947a9`, 12 commits, 15 files, +2846/-5. Merge commit on `staging`: `d0517b2e8805db01fc65b5810d34deb2b7ac438c` (parents `d7cc6e2` + `8d947a9`). Verified after the merge with `just build` + `just test` on `staging` @ `d0517b2`.
- manual LGTM: **not registered** — see the process debt below. The decision taken at close was to merge on the automated gate's evidence rather than on a recorded manual LGTM.
- next: the periodic-payments lane is closed. The next work is **B3** (2-of-3 dispute resolution, shared with Gonzalo), which also carries the `StartDispute` / `InDispute` debt recorded above.

### Process debt — the manual LGTM was never registered
- The PR was merged carrying the `UNVERIFIED — manual check pending` banner. The manual LGTM was never formally registered by anyone before or after the merge.
- The decision taken at merge time was to merge on the strength of the **automated gate's evidence** (`just build` + `just test` green on the PR head), given the time pressure of the hackathon. That decision is recorded here so it is not mistaken for a reviewed-and-approved merge.
- Consequence: the state file sat at `stage: pr-opened` / `manual LGTM: pending` for the whole window between the merge (2026-12-10T20:09:49Z) and this close, so the lane's memory was stale when the next person read it.
- Trigger to fix: **before the next PR is opened** — decide whether the manual LGTM is required, and if so record who/when in `## Evidence`; if it is waived, say so explicitly in the PR body instead of leaving a pending banner.

## Close record (martin-close)

**RECORDED** — the 8 decisions that survive, in `## Design` (confirmed at close); the 11 deferred items with their triggers, in `## Deferred`; the B3 `StartDispute`/`InDispute` debt, in `## Known debt for B3`; the plan archived at `.claude/archive/martin-periodic-payments-2026-12-10.md`; the process debt above, in `## Handoff`. The live state file is kept (not deleted): it is the lane's memory, and `.claude/` is untracked by repo convention.

**DEFERRED** — 11 items with named triggers (see `## Deferred`). None of them is a wish: each names the event that changes the answer.

**CONFIRMED** — `just build` (0 errors / 0 warnings, 10 validators, `✓ Build complete`) and `just test` (75 checks, 0 errors, 0 warnings; 6 test files / 17 tests; `✓ All tests passed`) re-run on **`staging` @ `d0517b2`**, the environment the change was delivered to, after the merge — including the full ephemeral Yaci devnet round-trip (payment API guards, native asset rent, arrears flagging, escrow deposit, gift card). `.env` verified untouched.

**UNOBSERVED** — two things the close could **not** observe:
1. **No CI.** The repo has no workflow; verification is local and manual. Nothing would have told us that `staging` broke between merges. The green run above is a point-in-time observation, not a continuous signal.
2. **Not deployed.** The lane ships to `staging`, but the validators have not been deployed to **preprod** yet (ticket D3a is pending), so no real-network transaction has exercised this code. The devnet round-trip is the strongest available signal, and it is not the same thing as a preprod deployment.

**TRACKED** — the 4 MEDIUM review findings (accepted as deferred, with triggers, in `PROYECTO.md` §14 and `## Deferred`) and the LOW findings (accepted as-is for the MVP). The `StartDispute`/`InDispute` debt is tracked here and scoped to B3. No GitHub issues were opened (no tracker in use; this session is write-restricted to files) — the tracking lives in this state file and in `PROYECTO.md` §14.

**LEARNED** — one thing worth changing next time: **the manual LGTM must be registered before the merge, or its waiver must be written down in the PR body.** A pending banner plus a merge is indistinguishable, later, from a merge that skipped review. The second-order lesson: close the `stage:` of the state file the same day as the merge — this lane's memory was stale for the whole window between the merge and the close, and a stale state file is what made the LGTM debt invisible until now.

### What to change next time
1. **Register the manual LGTM before the merge**, or document the exception formally in the PR body *and* in this state file. Do not merge with a pending `UNVERIFIED` banner and no recorded waiver.
2. **Do not stack multiple tickets on one branch** without declaring it. PR #5 carried 12 stacked commits against the "one branch per ticket" rule (`CONTRIBUTING.md` §3). It *was* declared in the PR body's "Open questions", which is the right way — but it should have been raised before the branch was created, not discovered at close.
3. **Close the state file's `stage:` the same day as the merge.** Here the merge was at `2026-12-10T20:09:49Z` and the close came later, leaving `stage: pr-opened` / `manual LGTM: pending` as the last word on a merged lane.
4. *(minor, found during this close)* `just test` leaves `devnet/.yaci-devnet.log` untracked in the working tree — `.gitignore` covers `logs/` and `yaci-cli.history` but not that file. Trigger: the next `.gitignore` touch — add `devnet/.yaci-devnet.log` next to the other Yaci run artifacts.
