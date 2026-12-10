# Branching workflow

Team: Gonzalo (B1/C1/D1 — escrow deposit) and Juan (B2/C2/D2 — periodic payments), working in parallel per the [development plan](https://claude.ai/artifact/LgRPn3krTrSEhTH6ZnEYZj) and [requirements spec](https://claude.ai/artifact/4fb1VmWe2u44hafHTYPf72).

Three tiers of branch:

```
feat/<ticket>-<slug>   →   staging   →   master
   (one per ticket)      (integration)   (final / judged)
```

## 1. `master`

- The branch the hackathon judges. **Only the commit declared on the final submission form is judged** — so `master` must always be in a state you'd be comfortable submitting.
- Nothing is pushed to `master` directly. It only receives merges from `staging`, and only at a sync checkpoint (CP1–CP4 in the whiteboard) where both lanes are integrated and green.
- Before merging `staging` → `master`: `just build && just test` (the full suite, including `just test-integration`) must pass on `staging` on a clean checkout.

## 2. `staging`

- The integration branch. This is where Gonzalo's and Juan's work meets.
- Created once from `master` (`git checkout -b staging master`) and kept alive for the whole hackathon — never deleted, never force-pushed.
- A feature branch merges into `staging` only once **its own ticket's Definition of Done is met** (per the requirements spec) — i.e. it builds, its own tests pass, and it's been tested against the local devnet where the ticket calls for that.
- `staging` can be red briefly while two tickets are being integrated together (e.g. right after a ticket merges and before the other person's dependent piece lands) — that's expected. It must be green again before promoting to `master`.

## 3. Feature branches — one per ticket

- Branch from `staging` (not `master`): `git checkout -b feat/<ticket>-<slug> staging`
- Naming: `feat/<ticket-id>-<short-slug>`, ticket id lowercase, matching the requirements spec. Examples:
  - `feat/b1.1-escrow-datum-redeemer`
  - `feat/b1.2-deposit-validator`
  - `feat/c1.1-create-deposit-tx`
  - `feat/b2.1-payment-datum-redeemer` (Juan)
- One ticket = one branch = one focused PR into `staging`. Don't bundle multiple tickets in one branch.
- Before opening the PR, rebase on current `staging` (`git fetch origin && git rebase origin/staging`) so the merge is a fast-forward or a clean merge — avoid merge commits that hide conflicts.
- PR description references the ticket id and lists which Acceptance Criteria it satisfies. Self-merge is fine once the ticket's own DoD is met (Juan isn't a mandatory reviewer given the time pressure), but open the PR rather than merging locally and pushing straight to `staging`, so there's a record of what landed and when.

## Sync points

At each whiteboard checkpoint (CP1–CP4), before moving on to the next phase:
1. Confirm both lanes' feature branches for that phase are merged into `staging`.
2. Run `just build && just test` on `staging` from a clean checkout.
3. Only then merge `staging` → `master`.

`master`'s tip right before the Dec 13, 18:00 UTC deadline is what gets declared (by commit SHA) on the submission form.
