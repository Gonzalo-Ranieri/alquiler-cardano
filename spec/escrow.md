# Deposit escrow

Specification for the security-deposit escrow protocol: the `EscrowDatum` /
`EscrowRedeemer` contract (ticket B1.1, `on-chain/lib/escrow.ak`) and the
`deposit_escrow` spending validator that enforces it (ticket B1.2,
`on-chain/validators/deposit_escrow.ak`).

## Actors

- **Tenant** — pays the security deposit into escrow at the start of the
  lease; entitled to a refund under the conditions below.
- **Landlord** — entitled to the deposit under the conditions below (e.g.
  agreed damages).
- Both parties are represented on-chain only as `Address` values on the
  datum. This MVP assumes key-based addresses for both: the validator checks
  signatures, and has no way to authorize a script-controlled landlord or
  tenant.

## Assets

- The security deposit, locked in lovelace (ADA) at the `deposit_escrow`
  script address. No native tokens are involved at this stage.

## Validator: `deposit_escrow`

Spending validator (Plutus V3). Unparameterized.

- **Datum:** `EscrowDatum` (ticket B1.1) — `deposit_amount`, `landlord`,
  `tenant`, `deadline`, `state`.
- **Redeemer:** `EscrowRedeemer` (ticket B1.1) — `Deposit`,
  `ReleaseToLandlord`, `RefundToTenant`, `StartDispute`.

### Rules enforced

| Redeemer | Precondition | Rule enforced |
|---|---|---|
| `ReleaseToLandlord` | `datum.state == Active` | Both landlord and tenant sign the transaction ("agreed condition" — there is no on-chain damages oracle, so the only form of agreement the chain can check is mutual consent), **and** the landlord is paid at least `deposit_amount` lovelace (summed across all outputs to the landlord's address). |
| `RefundToTenant` | `datum.state == Active` | The tenant signs, **and** either (a) the transaction's validity range is entirely after `datum.deadline` (the lease has run its course — the undisputed default) or (b) the landlord also signs (an early refund both parties agree to — the "cancellation / early-breach condition"), **and** the tenant is paid at least `deposit_amount` lovelace. |
| `Deposit` | — | Always rejected as a spend redeemer. See "Why `Deposit` is not a spend check" below — creating the escrow output doesn't spend anything at this script, so there is nothing for this validator to gate. |
| `StartDispute` | — | Always rejected. Placeholder only (ticket B1.1); dispute resolution is shared ticket B3's scope and is not implemented here. A deposit already `InDispute` cannot be released or refunded by this validator until B3 lands. |

### Why `Deposit` is not a spend check

In Cardano's eUTxO model, a spending validator only executes when an
*existing* UTxO at its own script address is consumed. The first time funds
are locked into escrow, nothing is being spent from the script address yet —
the tenant pays from a plain wallet UTxO into a new output at the script
address. There is also no adversarial scenario to defend against at that
point: the tenant can only lock their own funds, not anyone else's.

So "locks funds at the script address with the correct initial datum" (the
create-deposit acceptance criterion) is checked by `is_valid_initial_deposit`
in `deposit_escrow.ak` — a plain function, unit-tested in that module, that
the create-deposit transaction (ticket C1.1, off-chain) must satisfy when it
builds the output. It is intentionally **not** wired into the validator's
`spend` handler, since there is no spend to gate.

### Invariants

- A deposit can only ever be paid out once: `ReleaseToLandlord` and
  `RefundToTenant` both consume the one UTxO carrying the `EscrowDatum`, so
  after either succeeds there is no `Active` UTxO left to pay out again.
- The deposit can never be released to one party without either that
  party's lease having ended (refund only) or both parties' consent
  (release, or an early refund) — i.e. no unilateral seizure by the
  landlord, and no unilateral early withdrawal by the tenant.
- `InDispute` is a dead end for this ticket: once a deposit moves to
  `InDispute` (not yet implemented — would be via a future `StartDispute`
  spend once B3 exists), B1.2's rules no longer apply; resolving it back to
  `Released`/`Refunded` is shared ticket B3's responsibility.

## Transactions

- **Create deposit** (ticket C1.1, off-chain): tenant-signed transaction
  paying `deposit_amount` lovelace to the `deposit_escrow` script address
  with an inline `EscrowDatum { state: Active, .. }`. Not gated by this
  validator (see above); validated structurally off-chain via
  `is_valid_initial_deposit`.
- **Release to landlord**: spends the escrow UTxO with `ReleaseToLandlord`,
  signed by both landlord and tenant, paying the landlord.
- **Refund to tenant**: spends the escrow UTxO with `RefundToTenant`, signed
  by the tenant (plus the landlord if before `deadline`), paying the tenant.

## Out of scope for B1.2

- Dispute resolution (`StartDispute` validation, `InDispute` → terminal
  state transitions) — shared ticket B3.
- Any damages oracle or automated judgment of lease breach — there isn't
  one; `ReleaseToLandlord` relies on mutual consent instead.
