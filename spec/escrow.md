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

Spending validator (Plutus V3). **Parameterised** with the arbiter's
verification key hash — the deployment constant that fixes the third party of
the two-of-three dispute quorum. See [`dispute.md`](dispute.md).

- **Datum:** `EscrowDatum` (ticket B1.1) — `deposit_amount`, `landlord`,
  `tenant`, `deadline`, `state`.
- **Redeemer:** `EscrowRedeemer` (ticket B1.1, v2 since B3) — `Deposit`,
  `ReleaseToLandlord`, `RefundToTenant`, `StartDispute`,
  `ResolveDispute { to_landlord: Bool }`.

### Rules enforced

| Redeemer | Precondition | Rule enforced |
|---|---|---|
| `ReleaseToLandlord` | `datum.state == Active` | Both landlord and tenant sign the transaction ("agreed condition" — there is no on-chain damages oracle, so the only form of agreement the chain can check is mutual consent), **and** the landlord is paid at least `deposit_amount` lovelace by outputs tagged with this escrow's own reference (see "Payouts are scoped to the spent escrow UTxO" below). |
| `RefundToTenant` | `datum.state == Active` | The tenant signs, **and** either (a) the transaction's validity range is entirely after `datum.deadline` (the lease has run its course — the undisputed default) or (b) the landlord also signs (an early refund both parties agree to — the "cancellation / early-breach condition"), **and** the tenant is paid at least `deposit_amount` lovelace by outputs tagged with this escrow's own reference. |
| `Deposit` | — | Always rejected as a spend redeemer. See "Why `Deposit` is not a spend check" below — creating the escrow output doesn't spend anything at this script, so there is nothing for this validator to gate. |
| `StartDispute` | `datum.state == Active` | The landlord **or** the tenant signs, **and** exactly one output sits at the spent input's script address, carries at least the spent value, and carries an inline `EscrowDatum` equal to the old one with `state = InDispute`. No funds leave the script address. |
| `ResolveDispute { to_landlord }` | `datum.state == InDispute` | At least **two** of {landlord, tenant, arbiter} are among the transaction's required signers (counted over distinct parties), **and** the recipient is one of them — the landlord when `to_landlord` is true, the tenant when it is false — **and** the recipient is paid at least `deposit_amount` by outputs tagged with this escrow's own reference. |

The dispute rules are specified in full in [`dispute.md`](dispute.md).

### Payouts are scoped to the spent escrow UTxO

`ReleaseToLandlord`, `RefundToTenant` and `ResolveDispute` all pay through
the same `paid_to` check, and that check only counts an output toward the
required payout if it is **both** addressed to the right party **and**
carries an inline datum equal to `own_ref` — the `OutputReference` of the
escrow UTxO this validator invocation is spending. This mirrors
[`payment.md`](payment.md)'s invariant 9, "Schedule-scoped rent": without
the tag, a single transaction that spends several `deposit_escrow` UTxOs at
once (the ledger invokes the validator once per spent input, sharing one
transaction body — and therefore one set of outputs — across every call)
could let one payout output satisfy more than one escrow. Tagging the
payout to its own escrow's reference closes that gap; it does not change
who may be paid or how much — only that the payout counted must actually be
the one meant for this escrow.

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
  This holds per escrow even when several escrows are spent in the same
  transaction: each payout output must be tagged with its own escrow's
  `OutputReference` (see "Payouts are scoped to the spent escrow UTxO"
  above), so a single output cannot be counted toward more than one
  escrow's payout.
- The deposit can never be released to one party without either that
  party's lease having ended (refund only) or both parties' consent
  (release, or an early refund) — i.e. no unilateral seizure by the
  landlord, and no unilateral early withdrawal by the tenant.
- `InDispute` is not a dead end: once a deposit moves to `InDispute` it is
  exited only by `ResolveDispute`, which needs a two-of-three quorum
  (landlord, tenant, arbiter). While the escrow is contested, the two
  parties' unanimity is replaced by that quorum — the deliberate trade-off
  of ticket B3, stated in full in [`dispute.md`](dispute.md).
- The quorum is fixed by the deployment: the arbiter's key hash is a
  parameter of the validator, not a field of the datum, so whoever creates
  the escrow cannot choose the third party of their own dispute.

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

- Any damages oracle or automated judgment of lease breach — there isn't
  one; `ReleaseToLandlord` relies on mutual consent instead, and the
  contested cases are settled by the two-of-three quorum of ticket B3
  ([`dispute.md`](dispute.md)).
- Partial resolutions: the whole deposit goes to one party, never a split.

## Known limitation: one escrow per deployment address

`deposit_escrow` is unparameterised apart from the arbiter, so **every** lease
under one deployment shares a single script address, and the escrow datum
carries no per-lease identity token. `readEscrowState()` therefore returns the
first UTxO at that address that carries an inline datum.

The payment protocol does not have this problem. Its minting policy is
parameterised with the seed UTxO, so **each schedule gets its own script
address**, and within that address a one-shot thread token identifies the state
UTxO: `readState()` filters by that token and throws if two UTxOs ever carry it,
which is the double-satisfaction guard rather than a way to tell two schedules
apart.

This is masked today because the demo deployment holds a single lease. It stops
being theoretical the moment two leases exist under the same arbiter: the
reader would show the wrong tenant's deposit instead of failing loudly.

**Trigger to fix it:** the first deployment that manages more than one lease.
The fix is the pattern the payment schedule already uses — mint a one-shot
token with the escrow and require it on every spend, then key the reader by
that token instead of by address.
