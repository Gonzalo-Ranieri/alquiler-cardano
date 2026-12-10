# Handoff — the escrow dispute flow (B3) and what the next lane inherits

**Date:** 2026-12-10
**Status:** B3 implemented, verified and merged into `staging`
**Next lane:** C1.2 (release/refund builders) → C3 (integration) → D3a (preprod deploy)

The same guidance lives in
[`AGENTS.md`](../AGENTS.md) (section *"Current state — and what the next lane
inherits"*) for the agents; this file is the human version, with the concrete
steps and the checks to run.

---

## 1. What is on `staging` now

The security-deposit escrow can be contested. Before B3 the deposit only moved
under mutual consent, so a landlord asserting damages and a tenant disputing
them had **no way out**: the deposit stayed locked at the escrow's address
forever. B3 adds the escape hatch the hackathon brief asks for — a
**two-of-three signature quorum** over the landlord, the tenant and an arbiter.

```
Active ──StartDispute──► InDispute ──ResolveDispute{to_landlord}──► Released / Refunded
```

| Action | Who | What it does |
|---|---|---|
| `StartDispute` | the landlord **or** the tenant, alone | **Moves no funds.** The deposit stays at the escrow's own address and only the state changes. |
| `ResolveDispute { to_landlord }` | two of {landlord, tenant, arbiter} | Pays the whole deposit to one party. The recipient has to be one of the two who signed. |

The rules are specified in [`spec/dispute.md`](../spec/dispute.md), with the
escrow's own rules in [`spec/escrow.md`](../spec/escrow.md).

## 2. What the next lane has to take into account

**These are decided. Take them as they are — do not re-open them.**

### 2.1 The escrow's validator is parameterised now

```aiken
validator deposit_escrow(arbiter: VerificationKeyHash) { ... }
```

The arbiter is a **deployment constant**, not a field of the datum: whoever
creates the escrow must not be able to choose the third party of their own
dispute.

**The consequence to carry: the escrow's script hash changed, and with it the
script address.** The deployed value goes into the README with the preprod
addresses (D3b). Nothing is deployed yet, so this was free to change today —
after D3a it is not.

### 2.2 The redeemer vocabulary is v2

`EscrowRedeemer` gained `ResolveDispute { to_landlord: Bool }` **appended
last**, so the constructor indices do not move:

| Variant | Index | Note |
|---|---|---|
| `Deposit` | 0 | unchanged |
| `ReleaseToLandlord` | 1 | unchanged |
| `RefundToTenant` | 2 | unchanged |
| `StartDispute` | 3 | no longer a rejected placeholder — implemented |
| `ResolveDispute` | 4 | new |

`StartDispute` is **not** rejected any more: it is the way into the
`InDispute` state. Anything that assumed "the escrow's `StartDispute` always
fails" has to change.

### 2.3 The quorum is counted over *declared* signers

The two parties are declared with `guard.pubKey({ keyHash })`, which writes
`required_signers` into the transaction body. A party that signs only because
it owns an input it spends — the fee payer, typically — is **not** in that set
and does **not** count toward the quorum.

A transaction can carry three witnesses and still have a quorum of two. Do not
infer the quorum from the witnesses; declare it.

### 2.4 The off-chain contract takes the arbiter

```ts
new DepositEscrowContract({ provider, network, wallet, arbiterKeyHash });
```

`arbiterKeyHash` is 28 bytes of hex. The contract validates it and derives
its script address from the **parameterised** script. A contract that does not
apply the parameter derives a **different address** than the chain runs, and
the deposit locks where nobody can spend it from.

### 2.5 Two helpers landed that the next lane should use

- `readEscrowState()` — reads the escrow's datum and state from chain
  (`active | released | refunded | in_dispute`). This is the interface the
  dashboards (D1.1, D2.2) consume; it is exported from the package.
- `off-chain/src/plutus-data.ts` — the Plutus data codec, shared by the escrow
  and the payment protocol. **One codec, not two:** a second address encoder
  somewhere else is a second thing that can drift.

## 3. The three things to accept

1. **The quorum counts declared signers, not signers.** See 2.3.
2. **The recipient has to be one of the two who sign** — "the winner plus one
   other". It keeps the escrow's standing rule that money only moves to a
   party that agreed: without it, the tenant and the arbiter could push the
   deposit to the landlord, and the landlord and the arbiter to the tenant,
   without the recipient ever consenting.
3. **Arbitration replaces unanimity once contested.** While an escrow is
   `InDispute`, the arbiter's signature can substitute for the counterparty's.
   That is the deliberate trade-off of B3 — the alternative is a deposit that
   can never be recovered. It is invariant 9 of `spec/dispute.md`, and it
   belongs in the pitch's honesty section, not in a footnote.

## 4. What is still open — decide before the final commit

| # | Item | Why it matters | Trigger |
|---|---|---|---|
| 1 | **The deployment's arbiter.** No key hash has been chosen yet. | It fixes the escrow's script address. Free to change before D3a, expensive after. | before D3a |
| 2 | **Double satisfaction.** The escrow's `paid_to` is not tagged with the escrow's own `OutputReference`, so one payout to the landlord can satisfy two escrows at once. The payment validator prevents this by tagging rent with the schedule's reference; the escrow does not. The same gap applies to `ResolveDispute`. | Not fixed on purpose: it is validator logic, not a test fix, so it belongs with the escrow validator work. | with the next escrow validator change |
| 3 | **A split resolution** (damages). | Out of scope by decision: the whole deposit goes to one side. A split pays both parties, so both would have to sign, and the arbiter could no longer force an outcome. | if the demo needs it |

## 5. The checks to run

```bash
export PATH="$HOME/.aiken/bin:$PATH"    # aiken is not on PATH by default
just build     # 0 errors, 0 warnings · 10 validators
just test      # 107 Aiken checks · 9 test files / 32 tests · ✓ All tests passed
```

`just test` starts an ephemeral Yaci devnet and tears it down; the integration
suites really run against it (they self-skip when no devnet is reachable, so
"13 passed, 3 skipped" is **not** the evidence — the full suite is).

## 6. Where the evidence is

- `just build` → `Summary 0 errors, 0 warnings` · `Bundled 10 validators from blueprint.` · `✓ Build complete`
- `just test` → `Summary 107 checks, 0 errors, 0 warnings` · `Test Files 9 passed (9)` · `Tests 32 passed (32)` · `✓ All tests passed`
- The dispute flow was exercised on a real devnet and read back through the
  indexer: the deposit stays locked with `state = InDispute`, the resolution
  declares exactly two required signers, the landlord receives the whole
  deposit, and nothing is left at the escrow's address. The exact `curl`
  calls and the observed bodies are in
  `.claude/martin-b3-dispute.md`, section `## Verification`.

## 7. The branch workflow, unchanged

`feat/<ticket>-<slug>` forked from `staging`, rebased before the PR, one
ticket per branch. `staging` receives a PR per ticket and only when that
ticket's own Definition of Done is met; `master` is promoted from `staging`
at a checkpoint, with `just build && just test` green on a clean checkout.

The validator's spec moves in the same commit as the validator.
