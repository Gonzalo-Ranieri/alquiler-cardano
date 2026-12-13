# Plan B: a fresh lease, if the tenant mnemonic doesn't turn up

> **Not the path in use (2026-12-13).** The tenant mnemonic was recovered, so the
> run that closes the two missing transactions is
> `off-chain/scripts/finish-preprod-txs.ts` — it reuses the funded tenant and
> creates a new *escrow* rather than a whole new lease. This document is kept as
> the fallback for a deployment with no usable key at all. Current state:
> [`status.md`](status.md).

Context: `registerPayment` (B2 spend) and the B3 dispute path are still
missing a real preprod transaction, both blocked on the mnemonic of
`addr_test1qqqj4087…` (the current deployment's tenant — see
`docs/gonza-read.md` §3). If that key doesn't surface, this is the
fallback: a brand-new lease, with two wallets we generate and control
ourselves, covering all four validators without depending on any
previously-generated key.

**This does not touch the existing deployment or its documented
transactions.** The old escrow at `addr_test1wqrgjsuxau7…` is untouched;
this creates a second, independent one at the same script address (the
address is a pure function of the validator + arbiter key, which doesn't
change) — see "Why this is safe" below.

## What's already done (this commit)

- `escrow.ts`'s `readEscrowState()` now takes an optional
  `{ tenant, landlord }` filter, so it can find *this* lease's escrow among
  several at the same address instead of returning whichever one happens to
  be first (see `spec/escrow.md`, "Known limitation" — this is the off-chain
  half of that fix; the on-chain one-shot-token fix is still not done, and
  isn't needed for this path). Covered by new unit tests in
  `escrow.test.ts` ("escrow state reader"). Existing callers
  (`prepare-preprod-txs.ts`, the frontend) are unaffected — the filter is
  optional and the no-filter behaviour is unchanged.
- `off-chain/scripts/run-fresh-preprod-lease.ts` — a new script that runs
  the whole thing end to end: `createDeposit` → `createSchedule` →
  `registerPayment` → `startDispute` → `resolveDispute`, always reading the
  escrow back through the filter above. The dispute resolves with
  **landlord + tenant**, so no arbiter mnemonic is needed anywhere in this
  path.

## To run it

```bash
cd off-chain
node scripts/gen-wallet.mjs tenant      # generate + note the mnemonic
node scripts/gen-wallet.mjs landlord    # generate + note the mnemonic
# fund the TENANT address from the faucet:
#   https://docs.cardano.org/cardano-testnets/tools/faucet
# wait for the faucet tx to confirm, then:
MNEMONIC_TENANT="…" MNEMONIC_LANDLORD="…" npx tsx scripts/run-fresh-preprod-lease.ts
# review the printed addresses and the createDeposit tx, then:
MNEMONIC_TENANT="…" MNEMONIC_LANDLORD="…" npx tsx scripts/run-fresh-preprod-lease.ts --submit
```

One run with `--submit` does all five transactions back to back (the
script waits for each to confirm before building the next, since
`resolveDispute`'s payout has to be tagged with the dispute transaction's
own `OutputReference` — it can't be prepared ahead of time). Expect a few
minutes total, most of it spent waiting for preprod block inclusion.

After it finishes, update the README's four validator rows the same way
D3a/D3b did for the existing deployment — five new tx hashes
(`createDeposit`, `createSchedule`, `registerPayment`, `startDispute`,
`resolveDispute`) plus the new policy id and payment address from the
script's own output.

## Why this is safe

- `DEPOSIT_LOVELACE` defaults to 5 ADA (vs. the faucet's larger grant), so
  fees and the 1 ADA rent payment leave plenty of headroom.
- The arbiter key hash is read from `ARBITER_KEY_HASH` and defaults to the
  deployed one — **never pass a different one**: the escrow's script address
  is a function of it, and a different arbiter means a different address,
  which would make this an entirely separate (if harmless) deployment rather
  than a second lease under the existing one.
- The script refuses to run if `MNEMONIC_TENANT` and `MNEMONIC_LANDLORD`
  resolve to the same address (an easy mistake — see the original role
  mix-up in `docs/d3a-preprod-deploy.md`).
- It checks for an existing escrow under this exact tenant/landlord pair
  before creating anything, so re-running it after a partial failure won't
  double-spend the deposit (though resuming from the dispute step isn't
  automated — do that by hand if it comes to it).

## What this does not fix

The on-chain half of `spec/escrow.md`'s "Known limitation" (a one-shot
identity token on the escrow, so the contract itself — not just the
off-chain reader — can tell leases apart) is still open. This plan works
around it off-chain; it does not resolve it. That's deliberate — a
validator change has no business happening this close to the deadline.
