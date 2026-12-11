# Protocol specification

This folder holds the **specification** of alquiler-cardano: what the protocol
does and why it is safe, written as plain text (Markdown) for people to read.
Nothing in it is executed or built.

Use it to design a change before writing validators, and to review changes
against: if the code and the spec disagree, one of them is wrong.

## Conventions

- One document per protocol or feature (e.g. `giftcard.md`). Add new ones next
  to it and list them below.
- Each document describes **actors**, **assets**, **validators** (parameters,
  datum, redeemer, and the rules they enforce), **transactions** (inputs,
  outputs, mint), and the **invariants** the protocol must keep.
- Keep the spec in step with the code: a pull request that changes a validator
  updates its spec in the same change.
- Formal, machine-checked specifications belong to the formal-methods
  component, not here. This folder is the human-readable source of intent.

## Documents

- [`giftcard.md`](giftcard.md): the gift-card example protocol shipped with the
  generated project. Replace it with your own protocol's spec.
- [`escrow.md`](escrow.md): the security-deposit escrow protocol —
  `EscrowDatum`/`EscrowRedeemer` (ticket B1.1) and the `deposit_escrow`
  spending validator that enforces create/release/refund (ticket B1.2).
- [`payment.md`](payment.md): periodic rent payments (tickets B2/C2).
- [`dispute.md`](dispute.md): the two-of-three dispute resolution over the
  security deposit (ticket B3) — the `StartDispute` and `ResolveDispute`
  redeemers of the `deposit_escrow` validator, and the quorum they enforce.
