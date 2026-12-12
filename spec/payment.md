# Periodic payment protocol

## Overview

A **tenant** and a **landlord** agree on a rent schedule: a fixed amount of a
native asset, due every `period`, until the lease ends. The schedule lives in a
single UTxO at the `payment` script address, identified by a unique
**schedule token**. Each payment spends that UTxO, pays the landlord, and
recreates it with an appended, immutable receipt and the next due date. If the
tenant falls behind, anyone can attest the overdue state on-chain with
`CheckArrears`.

This document covers tickets B2.1 (datum/redeemer), B2.2 (validator), and the
off-chain side (C2.1/C2.2). It does not cover the deposit escrow (B1), dispute
resolution (B3), or the frontend (D2).

## Actors

| Actor    | Role                                                                    |
|----------|-------------------------------------------------------------------------|
| Tenant   | Creates the schedule, signs every payment, owes `amount` each period.   |
| Landlord | Receives `amount` of the rent asset on every registered payment.        |
| Anyone   | May attest that a schedule is overdue with `CheckArrears`.              |

## Assets

- **Rent asset**: any Cardano native asset, chosen when the schedule is
  created. Lovelace is `("", "")`; a stablecoin uses its policy id and asset
  name. The amount is denominated in the asset's smallest unit.
- **Schedule token**: a single token under the `payment_schedule` minting
  policy, parameterised by the seed UTxO. It tags the schedule's state UTxO so
  the state can never be confused with another UTxO at the same address.

## Validators

### `payment_schedule` (minting policy)

Parameters:
- `thread_name: ByteArray`: the asset name of the schedule token.
- `seed_utxo: OutputReference`: the seed UTxO, which must be spent when
  minting.

Redeemer: unused.

Rule: in the transaction, `seed_utxo` is among the inputs and exactly `+1` of
`thread_name` is minted under this policy. Because a UTxO can be spent only
once, at most one schedule token exists per seed. The mint must also produce
exactly one output carrying the token, with an inline `PaymentDatum` whose
`amount > 0`, `period > 0`, `payments` is empty, `arrears` is `False`, and
`tenant` is a public-key address. A script tenant could never authorise a
payment, so it is rejected at creation.

### `payment` (spending validator)

Parameters:
- `thread_policy: PolicyId`: the policy id derived from `payment_schedule`.
- `thread_name: ByteArray`: the schedule token's asset name.

Datum: `PaymentDatum` (see `on-chain/lib/payment_types.ak`).

Redeemer: `PaymentRedeemer`.

Common checks, for every redeemer:

1. The spent UTxO carries exactly one schedule token.
2. Exactly one output carries exactly one schedule token, and it sits at the
   same script address as the spent UTxO. That output is the next state UTxO.
3. The state output's value covers the spent value: no lovelace or token may
   leave the state UTxO. `CheckArrears` is permissionless, so this prevents a
   caller from draining it.

| Redeemer          | Must hold                                                                 |
|-------------------|---------------------------------------------------------------------------|
| `RegisterPayment { paid_at }` | `paid_at` falls inside the transaction's finite validity range, which is at most 10 minutes wide; `paid_at >= next_due - period`; the transaction spends at least one UTxO owned by the tenant's key (so the ledger requires the tenant's signature); the outputs tagged with the schedule's own reference (the spent state `OutputReference`) pay exactly `amount` of `asset` to `landlord` (split across tagged outputs is allowed); the new datum equals the old one with a `Payment { index: length(payments), due: next_due, paid_at, amount }` appended, `next_due + period`, and `arrears = False`. |
| `CheckArrears`    | The transaction's earliest execution time (finite lower bound, plus one when exclusive) is strictly after `next_due`; the new datum equals the old one with `arrears = True` and everything else unchanged. |
| `StartDispute`    | Always rejected. Out of scope for B3 — see [`dispute.md`](dispute.md).      |

## Transactions

### Create schedule

| | |
|---|---|
| Inputs  | The tenant's seed UTxO (`seed_utxo`), plus funding UTxOs. |
| Mint    | `+1` `thread_name` under `payment_schedule(thread_name, seed_utxo)`. |
| Outputs | The state UTxO at the `payment` address, carrying the schedule token, min ADA, and the initial `PaymentDatum`. |

### Register payment

| | |
|---|---|
| Inputs  | The state UTxO, plus at least one UTxO owned by the tenant's key (and any other funding). |
| Outputs | The rent (`amount` of `asset`) to the landlord, tagged with the state's `OutputReference` as an inline datum; the next state UTxO with the appended receipt and `next_due + period`. |
| Redeemer | `RegisterPayment { paid_at }` (the payment timestamp). |

### Check arrears

| | |
|---|---|
| Inputs  | The state UTxO. |
| Outputs | The next state UTxO with `arrears = True`; no funds move. |
| Redeemer | `CheckArrears`. |

## Invariants

1. **One schedule per seed.** Minting requires spending `seed_utxo`, and a UTxO
   can be spent only once.
2. **Single state UTxO.** The schedule token appears in exactly one output, at
   the same script address, on every transition.
3. **Append-only history.** The validator derives the expected new datum from
   the old one. A transaction that drops, reorders, or edits a past record is
   rejected.
4. **Exact rent.** The landlord receives exactly `amount` of `asset`; a
   different amount or asset fails.
5. **Tenant authorisation.** Only a transaction that spends a UTxO owned by
   the tenant's key can register a payment; the ledger requires the tenant's
   signature to spend it.
6. **No early payment.** A payment before `next_due - period` fails. A late
   payment is allowed and is recorded with its actual `paid_at`.
7. **Immutable terms.** `tenant`, `landlord`, `asset`, `amount`, and `period`
   cannot change while the schedule is being paid.
8. **State value preserved.** The successor state UTxO holds at least the
   value of the spent one; no ADA or token can leave it on a transition.
9. **Schedule-scoped rent.** Rent outputs carry the schedule's own reference as
   an inline datum, so one output cannot satisfy two schedules with the same
   landlord, asset and amount.
10. **Sane creation.** The mint policy rejects a schedule that could never be
    paid (non-positive amount or period, a script tenant, a pre-filled history
    or an arrears flag).

## Out of scope

- Closing the schedule at lease end and reclaiming the state UTxO's min ADA.
- Per-payment receipt tokens (the append-only history is the receipt).
- A grace period before `CheckArrears` can flag the schedule.
- Dispute resolution: `StartDispute` is a rejected placeholder, out of scope
  for B3 — see [`dispute.md`](dispute.md). The schedule has no locked funds to
  dispute, and clawing back past payments would mean reversing an append-only
  history, which is a different protocol.
- Price risk of a non-ADA rent asset.

## Implementation

- Validators: `on-chain/` (Aiken).
- Transactions and state reader: `off-chain/` (MeshJS).
- Tests: `just test` (Aiken unit tests, off-chain unit tests, and the devnet
  round-trip when a devnet is available).
- Compiled validators: `blueprint/plutus.json` (CIP-57 blueprint).
