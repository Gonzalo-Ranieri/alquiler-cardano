# Archived plan — martin-periodic-payments

> Archived by the `martin-close` stage on 2026-12-10, when the lane
> (tickets B2.1 / B2.2 / B2.3 / C2.1 / C2.2 / C2.3) closed as PR #5 merged into
> `staging` @ `d0517b2`.
>
> This is the **design plan of the lane as it shipped** — the record of what was
> decided and why, kept so the reasoning survives the conversation. The live
> lane state (evidence, handoff, close record) stays in
> `.claude/martin-periodic-payments.md`.
>
> This file is **not tracked by git** (`.claude/` is untracked by repo
> convention).

## Context

- repos: `.` -> `Gonzalo-Ranieri/alquiler-cardano` (single repo)
- base: `staging` @ `7d8fe1b` (source: `CONTRIBUTING.md` — feature branches fork
  from `staging`; user confirmed "PRs a staging, no a master")
- branch: `feat/b2.2-payment-validator` (contains B2.1 + B2.2/B2.3 +
  C2.1/C2.2/C2.3 + devnet fixes + review fixes; stacked)
- spec: conversation + the requirements spec; protocol spec in
  `spec/payment.md`
- shipped as: PR #5 -> `staging` @ `d0517b2` (merge commit), merged
  2026-12-10T20:09:49Z

## Gates

- build: `just build` (source: root `Justfile`)
- test: `just test` (source: root `Justfile`; includes the ephemeral devnet)
- lint: none configured
- coverage: none configured

## Skills

- plan: `ponytail`, `security-and-hardening`, `planning-and-task-breakdown`,
  `codebase-design`
- work: `+test-driven-development`, `+incremental-implementation`
- verify: `+ponytail-review` (Gate B), re-run after the review-fix drift
- pr: 6 review agents (`code-reviewer`, `typescript-reviewer`,
  `security-reviewer`, `pr-test-analyzer`, `silent-failure-hunter`,
  `type-design-analyzer`)
- close: `martin-close` (no source file was touched in this stage)

## Design — the plan as written

- `paid_at` travels in `RegisterPayment`; the validity range must be finite and
  at most 10 minutes wide.
- Tenant authorisation = the tx spends an input owned by the tenant's key
  (`extra_signatories` is empty during Mesh local evaluation).
- Rent outputs are tagged with the schedule's own `OutputReference` (inline
  datum); the validator sums only tagged outputs (anti double-satisfaction).
- The successor state value must cover the spent value (`CheckArrears` is
  permissionless).
- The mint policy validates the initial datum: `amount > 0`, `period > 0`,
  empty history, `arrears = False`, public-key tenant.
- The off-chain `addressData` is hand-encoded (`Some(Inline(Credential))`),
  because Mesh mishandles script stake credentials. `decodeDatum` returns the
  full `PaymentDatum` (tenant/landlord); `registerPayment` defaults the payee
  to the datum and checks an explicit option.
- `createSchedule` validates tenant pubkey, positive amount/period, safe
  integers, asset pair/hex, and rejects `payments`/`arrears` in terms.
- Deferred: per-payment receipt NFT, `CloseSchedule`, grace period, shared
  `blueprint.ts`, indexer history, discriminated `PaymentAsset`, explicit
  `PaymentTerms`/typed redeemer, `Payment.index` removal.

## Work delta

- on-chain: `on-chain/lib/payment_types.ak`, `payment_helpers.ak`,
  `validators/payment.ak`, `aiken.lock` (41 tests total; 36 payment).
- off-chain: `off-chain/src/payment.ts`, `payment.test.ts` (11),
  `payment.integration.test.ts`, `payment.api.integration.test.ts`,
  `vitest.config.ts`, `src/index.ts`.
- spec: `spec/payment.md`, `spec/README.md`.
- devnet: `devnet/scripts/devnet-test.sh` readiness timeout 150s -> 600s.
- not committed: `blueprint/plutus.json`/`on-chain/plutus.json` (build
  artifacts), `.claude/` (state).

## Deferred at plan time (expanded at close, with triggers)

1. Per-payment receipt NFT — trigger: if a receipt NFT is added (verifiable
   history as a first-class primitive).
2. `CloseSchedule` (min-ADA stranded when the lease ends) — trigger: if the
   lease has to end cleanly on-chain.
3. Grace period before flagging arrears — trigger: if automatic penalty is
   added.
4. Shared `blueprint.ts` between lanes — trigger: when maintaining two loaders
   starts to hurt.
5. History read from an indexer instead of the datum (history grows without
   bound) — trigger: if a schedule passes ~50 payments (tx size limit).
6. Discriminated `PaymentAsset` — trigger: if a third asset type appears, or
   a validation bug shows up.
7. Typed redeemer (redeemer tags are hardcoded) — trigger: if B3 adds a new
   redeemer.
8. Explicit `PaymentTerms` (today it is `Omit`) — trigger: if a field is added
   to the datum.
9. `PaymentScripts` as an opaque class (today a data clump) — trigger: if a
   third consumer needs the scripts.
10. `Payment.index` redundant with the list position — trigger: if a receipt
    NFT is added.
