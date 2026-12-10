# Staging integration & security audit — 2026-12-10

Branch: `test/staging-integration-audit`, off the `staging` tip at the time of
this audit (`d0517b2`, merge of PR #5: B2.1/B2.2/B2.3/C2.1/C2.2/C2.3 on top of
B1.1/B1.2/B1.3/C1.1).

Scope: everything merged into `staging` so far — Gonzalo's deposit escrow
(`escrow.ak`, `deposit_escrow.ak`, `escrow.ts`) and Juan's periodic payment
schedule (`payment_types.ak`, `payment_helpers.ak`, `payment.ak`,
`payment.ts`) — reviewed together, before Phase 3's shared B3/C3 work starts.

This is a **tests-and-documentation-only** change. No validator logic was
modified. Every finding below that looks like a bug is left exactly as found,
per this audit's own instructions, for a human decision before Phase 3.

---

## 1. Full clean build and test run

> **Addendum (2026-12-10, after this audit was merged into `staging`).** The
> devnet stage that could not run in the audit sandbox **was** re-run on a
> machine with working devnet access, and it **failed**: the new combined
> lease test was rejected by the ledger on its second payment. Cause: the test
> dated that payment to the *next* period, and the builder derives the tx
> validity range from `paidAt` (`[paidAt - slack, paidAt + 2min]`), so the
> whole range sat ahead of the chain tip and the ledger refused the
> transaction. The test — not the validator — was wrong: the protocol allows a
> payment dated inside the open window (`paid_at >= next_due - period`), and
> the period advances by the payment count. Fixed on
> `fix/c3-combined-payment-window`; the on-chain and off-chain suites were
> green throughout.

From a fresh checkout of the branch:

```
rm -rf on-chain/build blueprint/plutus.json off-chain/node_modules off-chain/dist
just build
just test
```

- **`just build`**: on-chain (`aiken build`) compiled with 0 errors/0 warnings
  and produced `blueprint/plutus.json`; off-chain (`npm install && npm run
  build`) installed cleanly and bundled all 10 validators from the blueprint
  into `src/blueprint.generated.ts`.
- **on-chain tests** (`aiken check`): **90 checks, 0 errors, 0 warnings** (75
  pre-existing + 15 added by this audit — see §3 and §5).
- **off-chain tests** (`vitest run`): **14 passed, 5 skipped** (2 test files
  with assertions; 5 devnet-gated `*.integration.test.ts` files correctly
  self-skip with no `INDEXER_URL` set, per the project's existing
  `canRun`/`describe.skip` convention — this is the intended "no devnet"
  behavior, not a failure).
- **devnet integration** (`just test-integration`, the last stage of `just
  test`): **could not complete in this sandbox.** The ephemeral Yaci devnet's
  JVM process fails to download the `cardano-node` binary over TLS
  (`PKIX path building failed … unable to find valid certification path`),
  and there is no Docker daemon available as a fallback. This is an
  environment limitation of the audit sandbox, not a defect in the project:
  `devnet-test.sh`'s own 600-second readiness timeout fired exactly as
  designed, tore the ephemeral devnet down, and exited non-zero. **This stage
  was not verified by this audit** and should be re-run in an environment
  with real devnet access before Phase 3; everything else in `just test`
  passed.

Net: on-chain and off-chain are each internally consistent and pass together
from a fresh checkout. The one stage this audit could not execute is called
out explicitly rather than silently assumed to pass.

---

## 2. Cross-component consistency review (escrow vs. payment)

- **Address encoding.** `escrow.ts` uses MeshJS's own `mPubKeyAddress` helper
  (including its 3-argument script-stake-credential form). `payment.ts`
  hand-rolls an equivalent `addressData()`/`decodeAddress()`, with a comment
  claiming Mesh's helper mishandles a script stake credential. Reading
  `@meshsdk/common`'s source directly (pinned version `2.0.1`, per
  `off-chain/package.json`) shows the two encodings are **byte-for-byte
  identical** for that case — the claimed Mesh bug does not reproduce today.
  Minor finding: duplicated logic justified by a comment that's stale (or was
  never quite accurate) for the pinned Mesh version, with the two
  implementations free to drift further apart over time since only one side
  is backed by the library.
- **The double-satisfaction gap is itself a cross-component inconsistency.**
  `payment.ak` tags every rent payout with its own schedule reference
  (`paid_to_landlord`'s `InlineDatum(own_ref)` tag, documented as spec
  invariant #9 in `spec/payment.md`: "Schedule-scoped rent"). `escrow.ak`'s
  `paid_to` has no equivalent binding. Same two authors, same week, same
  class of bug — caught and fixed on one side, not raised on the other. See
  §3.
- **Datum shape asymmetry.** Field order reverses tenant/landlord between
  `EscrowDatum` and `PaymentDatum` (cosmetic). More substantively, `Escrow`
  models its lifecycle with an explicit sum type (`EscrowState`:
  Active/Released/Refunded/InDispute, with two genuine terminal states);
  `Payment` has no terminal-state concept at all — by design, per
  `spec/payment.md`, a schedule just keeps accruing payments. Worth being
  aware of as a structural difference, not a bug on either side.
- **A real point of alignment.** Both validators independently converged on
  the same `StartDispute` redeemer name and the same "always reject — B3 will
  wire this up" placeholder behavior. Worth noting as something that *did*
  come out consistent despite no live cross-review.
- **Tenant/landlord distinctness.** `escrow.ak`'s `is_valid_initial_deposit`
  checks `landlord != tenant` (off-chain-only, see §3). `payment_schedule`'s
  mint policy has no equivalent check anywhere. See §5 for a concrete test
  confirming this on the payment side.
- **Multi-signer tx building.** No inconsistency to report: escrow's
  off-chain release/refund builders (ticket C1.2) haven't landed yet
  (`escrow.ts` only exports `createDeposit`), so there's nothing on that side
  to compare against payment's multi-signer-adjacent code yet. Expected gap,
  not a new finding.
- **Minor, out-of-scope doc inconsistency.** `README.md`'s Network section
  still says "generated for preview," while `.env`/`.env.example` set
  `CARDANO_NETWORK=preprod` per the hackathon's rules. One-line doc staleness,
  unrelated to the validators — flagging in passing, not chasing further.

---

## 3. The flagged double-satisfaction risk (PR #3 / commit `fadd487`)

**Confirmed, and worse than "equal amounts only."**

`deposit_escrow.ak`'s `paid_to` helper:

```
fn paid_to(outputs: List<Output>, party: Address) -> Int {
  outputs
    |> list.filter(fn(output) { output.address == party })
    |> list.foldl(0, fn(output, total) { total + assets.lovelace_of(output.value) })
}
```

sums **every** output in the transaction addressed to `party`, with no
binding to the specific escrow UTxO being spent (the `spend` handler's own
`_own_ref: OutputReference` parameter is explicitly unused, underscore-prefixed).
`validate_release`/`validate_refund` only ever check
`paid_to(self.outputs, datum.landlord) >= datum.deposit_amount`.

Contrast with `payment.ak`'s `paid_to_landlord`, which filters outputs by
`output.datum == InlineDatum(own_ref)` — the schedule's own reference — so one
payout can never be double-counted across two schedules. `deposit_escrow.ak`
has no equivalent tag.

**Reproduction (both directions), via direct Aiken validator invocation —**
this audit could not bring up a live devnet (see §1), so "concrete, not
theoretical" was established by calling the compiled `deposit_escrow.spend`
handler directly against hand-built `Transaction` values, which still
executes the real on-chain validator logic, just not via a submitted
transaction. Tests added in `on-chain/validators/deposit_escrow.ak`:

1. **`double_satisfaction_two_escrows_same_landlord_equal_amounts`** — two
   separate escrows, same landlord, same `deposit_amount`. A single payout
   output covering exactly *one* deposit amount. Calling `spend` once per
   escrow's own `own_ref` (same underlying `Transaction`) — **both calls
   return `True`.** One payout satisfies both validator invocations.
2. **`double_satisfaction_two_escrows_same_landlord_unequal_amounts`** — a
   50M-lovelace deposit and a 1M-lovelace deposit, same landlord. A single
   output covers only the *big* one. **Both calls still return `True`** — the
   small escrow is released even though not one lovelace of its own deposit
   was ever paid. This generalizes: an attacker (or a landlord colluding with
   a counter-signing tenant on each escrow individually) can drain an
   arbitrary number of same-landlord escrows from a single payout, as long as
   each individual `deposit_amount` fits under it.
3. **`double_satisfaction_two_escrows_same_tenant_refund`** — the same hole
   mirrored on `RefundToTenant`: two leases, same tenant, both past deadline,
   one refund output, both calls approved.

All three pass under `aiken check` today (3/3), i.e. the vulnerability is
real and currently exploitable in the compiled validator, not just a
theoretical risk from the PR #3 review.

**Real-world impact for this project:** `ReleaseToLandlord` requires both
landlord and tenant signatures, and `RefundToTenant` (pre-deadline) also
requires both — so the most direct exploitation needs some cooperation from
whoever can get the required signatures onto one transaction. But a landlord
(or tenant) holding multiple concurrent leases with the same counterparty has
every incentive to combine their release/refund transactions "for efficiency"
and would, under current validator logic, only need to actually fund the
largest one. Post-deadline `RefundToTenant` is tenant-only-signed, which is a
more direct single-party exploitation path: a tenant with multiple expired
escrows at the same (or no) landlord collusion needed, refunding all of them
from one real payout. **This is left unfixed, exactly as found, per this
audit's instructions — see §6.**

---

## 4. Combined end-to-end devnet test

Added `off-chain/src/lease.combined.integration.test.ts`: one devnet session,
one tenant/landlord pair representing a single lease, exercising:

1. `DepositEscrowContract.createDeposit` (C1.1)
2. `PaymentContract.createSchedule` (C2.1), same tenant/landlord
3. `PaymentContract.registerPayment` (C2.1) — first period
4. `PaymentContract.registerPayment` (C2.1) — second period, advancing
   `next_due`
5. A final check that the escrow UTxO is still sitting `Active` at the
   escrow script address, for its original amount, untouched by the two
   payment-schedule transactions — i.e. the two flows for one lease are
   independent of each other.

Explicitly **not** exercised, as expected and allowed by the ticket:

- **Release/refund of the deposit (C1.2)** — `escrow.ts` only exports
  `createDeposit`; there is no `releaseToLandlord`/`refundToTenant` builder
  to call yet. Noted as a gap, not worked around.
- **Full three-validator interaction (the dispute multisig, B3)** — doesn't
  exist on-chain yet. Out of scope entirely, not a gap.

This file is gated exactly like the existing `*.integration.test.ts` files
(`canRun = indexerUrl !== "" && hasBundledBlueprint()`) and type-checks
cleanly (`tsc --noEmit`), but — per §1 — could not be executed against a real
devnet in this sandbox. It should be run for real before Phase 3.

---

## 5. Edge-case sweep

Each gap below has a concrete new test (not just prose), added under clearly
marked `STAGING INTEGRATION AUDIT` sections in the relevant files.

### `on-chain/validators/deposit_escrow.ak`

| Test | What it proves |
|---|---|
| `zero_amount_release_needs_no_payout` | A zero-`deposit_amount` escrow's `ReleaseToLandlord` succeeds with **no payout output at all** (both signatures present). Reachable because `is_valid_initial_deposit`'s `deposit_amount > 0` check is off-chain-only and not enforced at spend time (by this module's own design — see its "Why `Deposit` is not a spend check" note). |
| `zero_amount_refund_needs_no_payout` | Same hole, `RefundToTenant` side. |
| `negative_amount_release_needs_no_payout` | A negative `deposit_amount` (e.g. `-5_000_000`) makes `paid_to(...) >= deposit_amount` trivially true for **any** payout, including none. |
| `identical_landlord_and_tenant_release_needs_one_signature` | If `landlord == tenant` (same key), `ReleaseToLandlord`'s "both parties sign" check collapses to **one** signature, since both lookups hit the same `extra_signatories` entry. Also off-chain-only guarded (`is_valid_initial_deposit`), not spend-time enforced. |
| `refund_lease_ended_boundary_validity_starts_at_deadline` | Pins down the exact deadline boundary: a validity range starting **at** `datum.deadline` (not `deadline + 1`) correctly **fails** `RefundToTenant`'s "lease ended" check — `interval.is_entirely_after` is strict, matching the spec's intent. Confirms correct behavior at the boundary itself, closing a gap in test coverage (previous tests only used `deadline ± 1`). |
| `fail_release_to_landlord_when_in_dispute` / `fail_refund_to_tenant_when_in_dispute` | The existing "already terminal" tests only covered `Released`/`Refunded`. `InDispute` — representable in `EscrowDatum` today, reachable once B3 lands — correctly rejects both redeemers too (the `state == Active` guard already covers it). |
| `success_release_to_landlord_with_extra_unrelated_output` | Sanity check: an extra output to an unrelated third party, alongside a correct and sufficient payout, does not block a legitimate release. Confirms `paid_to`'s summing behavior is otherwise sound. |

### `on-chain/validators/payment.ak`

| Test | What it proves |
|---|---|
| `identical_tenant_and_landlord_mint_succeeds` | `payment_schedule.mint` has **no check** that `datum.tenant != datum.landlord` — a schedule minted with the same key on both sides succeeds today. The off-chain analog: `payment.ts`'s `validateTerms` has no equivalent check either (escrow's `assertValidInitialDeposit` does — see the off-chain test below). |
| `success_register_validity_exactly_at_max_window` / `fail_register_validity_one_ms_over_max_window` | Pins the exact `max_window_ms` (10-minute) boundary for `is_narrow`: a validity range **exactly** that wide succeeds (the check is `<=`), one millisecond wider fails. Previous tests only used a far-oversized (40-minute) width. |
| `success_register_payment_with_extra_unrelated_output` | Sanity check: an extra output to an unrelated address, alongside the tagged state + rent outputs, doesn't block a legitimate `RegisterPayment`. |

### `off-chain/src/payment.test.ts`

| Test | What it proves |
|---|---|
| `"does not reject a schedule whose tenant and landlord are the same address"` | `PaymentContract.createSchedule`'s private `validateTerms` checks the tenant is a pubkey address, and that amount/period/nextDue/asset shape are sane — but never compares `terms.tenant` to `terms.landlord`. The call fails for an unrelated reason (no real wallet behind this offline contract), confirming the tenant/landlord-identical case specifically is **not** what stops it — unlike `escrow.ts`'s `assertValidInitialDeposit`, which checks this before ever building a transaction. |

### Not re-tested (already adequately covered)

- **Zero/negative amount and period at mint time (payment side):**
  `fail_mint_zero_amount`/`fail_mint_zero_period` already cover the `> 0`
  boundary; a negative value hits the exact same comparison and would be
  redundant to retest.
- **The `CheckArrears` boundary** (`earliest > datum.next_due`, exactly at
  `next_due`): already covered by the existing `fail_check_arrears_before_due`
  test, which uses `paid_at == datum.next_due` — the boundary itself.

### Noted but not test-written: concurrent payments racing the same arrears check

The eUTxO model prevents this structurally, not at the validator level: a
`CheckArrears` transaction and a `RegisterPayment` transaction both consuming
the *same* state UTxO cannot both land — only one can ever successfully spend
a given UTxO, and the loser is rejected by the ledger itself (a double-spend),
before either validator's business logic is even relevant. There is no
Aiken-unit-test way to demonstrate "two transactions racing" since a unit
test operates on one synthetic `Transaction` value; demonstrating this
needs two real transactions submitted against a live devnet, racing for
real. This is flagged for whoever re-runs the devnet-integration stage (§1)
to confirm empirically, but it is expected to behave correctly by
construction — not something this audit is raising as a risk.

---

## 6. Unresolved risks needing a human decision before Phase 3

**Not fixed, by this audit's own instructions — flagging only.**

1. **Double-satisfaction in `deposit_escrow.ak` (§3) — headline risk.**
   Confirmed concretely (3 passing Aiken tests reproducing it), generalizes
   beyond equal-amount escrows, and has a real single-party exploitation path
   via `RefundToTenant`. The fix shape is already proven out on the payment
   side (`payment.ak`'s own-ref-tagged `paid_to_landlord`) — a tag scoping
   each payout to its own escrow UTxO reference would close this the same
   way. This needs a decision on when/how to apply that fix, not more
   investigation.
2. **No `tenant != landlord` check anywhere on-chain for payment schedules**,
   and no equivalent off-chain client-side check either (§5). Low severity on
   its own (doesn't let an attacker harm a third party), but worth deciding
   whether to add the same guard escrow already has off-chain, and whether
   either side should enforce it on-chain rather than relying on client
   discipline.
3. **`deposit_escrow.ak`'s spend-time checks don't validate `deposit_amount >
   0` or `landlord != tenant`** (§5) — those checks exist in
   `is_valid_initial_deposit` but are, by design, never applied to the actual
   spend path. This is consistent with the module's documented design
   rationale ("nothing is being spent yet" at deposit time), but it does mean
   a non-conforming create-deposit transaction (bypassing
   `escrow.ts`'s `assertValidInitialDeposit`) can currently produce a
   datum shape that breaks the payout-amount or mutual-consent checks
   entirely. Worth a decision on whether any of this should move on-chain.
4. **Duplicated address-encoding logic in `payment.ts`**, justified by a
   comment describing a Mesh bug that doesn't reproduce in the pinned
   version (§2). Low severity, but a decision on whether to switch to Mesh's
   own helper (matching `escrow.ts`) would remove a future drift risk.

## Expected gaps — not flagged as risks

- **`off-chain/src/escrow.ts` has no `releaseToLandlord`/`refundToTenant`
  builder yet** (ticket C1.2). Confirmed absent; this is why §4's combined
  test stops after the deposit stays `Active`.
- **No on-chain dispute-multisig validator yet** (ticket B3). `StartDispute`
  is a consistent placeholder on both sides (§2); nothing to test yet.
- **The devnet-integration stage of `just test` did not run** in this
  sandbox (§1) — an environment limitation, not a code defect. Re-run before
  Phase 3.
