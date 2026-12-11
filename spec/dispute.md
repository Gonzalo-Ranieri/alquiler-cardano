# Dispute resolution (2-of-3)

> Specification for ticket B3. Implemented by `on-chain/validators/deposit_escrow.ak`
> (the `StartDispute` and `ResolveDispute` redeemers) and
> `off-chain/src/escrow.ts` (the `startDispute` and `resolveDispute`
> builders).
>
> Related: [`escrow.md`](escrow.md) (the escrow this flow extends),
> [`payment.md`](payment.md) (the payment schedule, explicitly **not** covered
> by this document).

## Overview

The deposit escrow (B1) pays out under mutual consent: releasing to the
landlord needs both parties to sign, refunding to the tenant needs the tenant
plus either the landlord or an expired lease. There is no on-chain oracle for
"the tenant damaged the flat", so those two rules cover only the cases both
parties already agree on. Everything else — damages the landlord asserts, a
breach the tenant disputes — has no exit: the deposit stays locked at the
escrow's script address forever.

This document specifies the escape hatch: a **two-of-three signature quorum**
over the landlord, the tenant and an optional arbiter that decides where a
contested deposit goes. The escrow gains one non-terminal state (`InDispute`)
and two actions (`StartDispute`, `ResolveDispute`); it gains no new script, no
new address, no new policy id and no new datum field.

## Actors

| Actor | Role |
|---|---|
| **Tenant** | Pays the security deposit into escrow. May open a dispute. May be the recipient of a resolution. |
| **Landlord** | The counterparty named in the datum. May open a dispute. May be the recipient of a resolution. |
| **Arbiter** | The neutral third party. Its key hash is a **deployment constant** — a parameter of the `deposit_escrow` validator — so the escrow creator can neither choose nor change it. Its signature breaks a tie between the other two. |

The landlord and the tenant are the escrow's key-based addresses on the datum.
The arbiter is a public key hash fixed by the deployment. **All three must be
key-based**: the quorum counts verification-key hashes among the transaction's
required signers, so a script-controlled party can never take part.

If the deployment's arbiter key is one that nobody holds, the quorum degrades
gracefully to "the landlord and the tenant must both sign" — B1's original
rule.

## Assets

- The security deposit, in lovelace, locked at the `deposit_escrow` script
  address. A dispute **never moves it**: it stays in the escrow's own UTxO.

## Validator: `deposit_escrow` (extended)

Spending validator (Plutus V3). **Parameterised** with the arbiter's
verification key hash.

```aiken
validator deposit_escrow(arbiter: VerificationKeyHash) { ... }
```

- **Datum:** `EscrowDatum` — `deposit_amount`, `landlord`, `tenant`,
  `deadline`, `state`. **Unchanged by this ticket.**
- **Redeemer:** `EscrowRedeemer` (v2) — `Deposit`, `ReleaseToLandlord`,
  `RefundToTenant`, `StartDispute`, `ResolveDispute { to_landlord: Bool }`.
  `ResolveDispute` is appended last, so the constructor indices of the existing
  variants do not move.

### Rules enforced

| Redeemer | Precondition | Rule enforced |
|---|---|---|
| `ReleaseToLandlord` | `datum.state == Active` | Both the landlord and the tenant are among the transaction's required signers, **and** the landlord is paid at least `deposit_amount` lovelace (summed across all outputs to the landlord's address). |
| `RefundToTenant` | `datum.state == Active` | The tenant is among the required signers, **and** either the transaction's validity range is entirely after `datum.deadline` or the landlord is also among the required signers, **and** the tenant is paid at least `deposit_amount`. |
| `Deposit` | — | Always rejected as a spend redeemer (see `escrow.md`, "Why `Deposit` is not a spend check"). |
| `StartDispute` | `datum.state == Active` | The landlord **or** the tenant is among the required signers, **and** exactly one output sits at the spent input's script address, carries at least the spent value, and carries an inline `EscrowDatum` equal to the old one with `state = InDispute`. No funds leave the script address. |
| `ResolveDispute { to_landlord }` | `datum.state == InDispute` | At least **two** of {landlord, tenant, arbiter} are among the required signers (counted over distinct parties), **and** the recipient is one of them — the landlord when `to_landlord` is true, the tenant when it is false — **and** the recipient is paid at least `deposit_amount`. |

### How the quorum is counted

The count is taken over `tx.extra_signatories`, the transaction's **required
signers**. The ledger enforces in phase 1 that every key in that set has a
matching signature, so a party that is listed there has signed the
transaction. A party that merely signs because it owns an input it spends
(for instance because it paid the fee) is **not** in that set and does not
count toward the quorum. The off-chain builder therefore has to declare the
two chosen parties as required signers explicitly.

### State machine

```
  Active ──StartDispute──► InDispute ──ResolveDispute{to_landlord: true}──►  terminal
                                │
                                └────────ResolveDispute{to_landlord: false}─►  terminal
```

`Active → InDispute` moves no funds: the deposit stays locked at the same
script address, in a new UTxO whose datum is the old one with
`state = InDispute`. `InDispute → terminal` pays the whole deposit to one
party and ends the escrow — there is no successor state output, exactly like
`ReleaseToLandlord` and `RefundToTenant` today.

`Released` and `Refunded` are terminal: every redeemer is rejected from them.

## Transactions

### Open a dispute

| | |
|---|---|
| Inputs | The escrow UTxO (state `Active`), plus a funding input from the opener's wallet. |
| Required signers | The opener: the landlord **or** the tenant (one key). |
| Outputs | Exactly one output at the escrow's script address, value ≥ the spent UTxO's value, inline datum `EscrowDatum { …, state: InDispute }`. Change output to the opener. |
| Redeemer | `StartDispute` |
| Net effect | The deposit stays locked. The escrow leaves bilateral control and enters the two-of-three regime. |

### Resolve a dispute

| | |
|---|---|
| Inputs | The escrow UTxO (state `InDispute`), plus a funding input from whoever pays the fee. |
| Required signers | Exactly two of {landlord, tenant, arbiter}, **including the recipient**. |
| Outputs | The whole `deposit_amount` to the recipient, tagged with this escrow's own `OutputReference` as an inline datum (see [`escrow.md`](escrow.md), "Payouts are scoped to the spent escrow UTxO"). Change output to the fee payer. |
| Redeemer | `ResolveDispute { to_landlord }` |
| Net effect | The escrow ends; the deposit is paid out. |

The two signatures are collected on the **same transaction body**: the builder
declares the two chosen parties as required signers, and each party signs that
body with its own wallet.

## Invariants

1. **A dispute moves no funds.** `StartDispute` produces a successor output at
   the same script address carrying at least the spent value; the deposit never
   leaves the escrow address during a dispute.
2. **Single state UTxO.** Exactly one output sits at the escrow's script
   address, and its datum equals the previous one with `state = InDispute`:
   the amount, the landlord, the tenant and the deadline are immutable.
3. **Only `ResolveDispute` moves a disputed deposit.** From `InDispute`,
   `ReleaseToLandlord` and `RefundToTenant` are rejected.
4. **Two of three.** A resolution is valid only if at least two of
   {landlord, tenant, arbiter} are among the transaction's required signers.
5. **The recipient consents.** The party that receives the deposit is one of
   the required signers.
6. **The quorum is fixed by the deployment.** The arbiter is a validator
   parameter; the escrow creator cannot choose or change it.
7. **Only the two parties can open a dispute.** `StartDispute` requires the
   landlord or the tenant among the required signers.
8. **The deposit is paid out at most once.** Every payout redeemer consumes the
   one escrow UTxO, and the payout counted toward it must be tagged with
   that escrow's own `OutputReference` — so a transaction resolving several
   escrows at once cannot let one payout output satisfy more than one
   (see [`escrow.md`](escrow.md), "Payouts are scoped to the spent escrow
   UTxO").
9. **Arbitration replaces unanimity once contested.** While an escrow is
   `InDispute`, the arbiter's signature can substitute for the counterparty's.
   This is the deliberate trade-off of the ticket: the alternative is a deposit
   that can never be recovered.
10. **Key-based parties only.** A script-controlled landlord or tenant can
    neither satisfy a signature check nor count toward the quorum.

## Off-chain

`off-chain/src/escrow.ts` — the same contract class that builds the
create-deposit transaction.

| Function | What it does |
|---|---|
| `getDepositEscrowScript(blueprint, arbiterKeyHash)` | The parameterised spend script. |
| `DepositEscrowContract` | Now takes `arbiterKeyHash`; `scriptAddress` is derived from the parameterised script. |
| `readEscrowState()` | The escrow UTxO and its decoded datum and state (`active \| released \| refunded \| in_dispute`), or `undefined` when no escrow exists. |
| `startDispute(escrowUtxo, openedBy)` | Builds the transaction that opens a dispute. |
| `resolveDispute(escrowUtxo, { toLandlord, signers })` | Builds the two-of-three resolution. `signers` names two distinct parties of {landlord, tenant, arbiter}; the recipient must be one of them. |

Both builders return the **unsigned** transaction: the caller collects the
signatures (`built.sign({ signers: [...] })`, or a remote co-signer's
`signTx` + `addWitnesses`) and submits it.

The builders fail fast, before any transaction is assembled, with a message
that names the failed condition — the pattern of `assertValidInitialDeposit`
and `PaymentContract.validateTerms`. The one that matters most:

```
a dispute resolution needs 2 of the 3 parties (landlord, tenant, arbiter); got 1
```

## The write flow in the frontend (D1.2)

Releasing, refunding and resolving all need **two** signatures on the same
transaction body: the quorum counts the transaction's *required signers*, and
the ledger refuses a transaction whose declared signers have not signed
(invariants 4 and 5 above). A browser holds one CIP-30 wallet at a time, so a
one-click button cannot exist without lying about what happened.

The dashboard therefore **builds and exports**:

1. The browser builds the transaction with the off-chain builder and signs it
   with the connected wallet — a partial signature, the only one it can give.
2. It shows the transaction's CBOR (the hex a CIP-30 wallet's `signTx` takes)
   and who is still missing a signature, by name: the landlord, the tenant or
   the arbiter.
3. The other party signs that same body in their own wallet and submits it.

What this implies for the demo:

- **It needs two wallets and two devices** (or one device and one exported
  file). Nothing is lost between them: it is the same body, and the second
  signature completes it.
- **The tenant's rent payment is the exception**: `RegisterPayment` needs one
  signature, so the tenant screen signs and submits it in the browser, end to
  end.
- **The exported artifact is a transaction body, not a file to run**: whoever
  signs it is signing a transaction that pays the deposit to the party the
  dashboard named — so the dashboard has to say which one, and it does.

This is a deliberate trade-off. Two wallets in one browser, each adding its
own witness to a re-serialized transaction, is possible but depends on how the
wallets re-serialize the body; and it hides from the audience the very thing
the protocol is about — that the money only moves when the parties agree.

## Out of scope

- **The payment schedule.** `payment.ak`'s `StartDispute` stays a rejected
  placeholder. The rent has already been paid, so there are no locked funds to
  dispute; clawing back past payments would mean reversing an append-only
  history, which is a different protocol.
- **Partial resolutions.** The whole deposit goes to one party. A damages split
  is the realistic dispute outcome and is deliberately deferred: a split pays
  both parties, so both must sign, and the arbiter could no longer force an
  outcome.
- **The lease deadline inside `InDispute`.** While the escrow is in dispute the
  tenant's "the lease ended" refund path is blocked; only the quorum resolves
  it.
- **A script-based arbiter**, and a per-lease arbiter.
- **An on-chain damages oracle.** There is none; the arbiter's signature is the
  substitute.
- **The frontend.** `readEscrowState()` is the interface the dashboards
  (D1.1, D2.2) will consume.
