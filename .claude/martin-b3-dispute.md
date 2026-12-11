# martin-b3-dispute — B3 · Dispute multisig (2-of-3)

> **Stage:** plan. **No implementation code in this stage.** This document is the
> deliverable; it waits for Juan's approval before `martin-work` starts.
>
> Language: plain technical English, per the repo convention.

---

## Handoff (martin workflow state)

```yaml
Context:
  repos: /tmp/opencode/lane-b -> Gonzalo-Ranieri/alquiler-cardano (single repo)
  base: staging (source: merged PRs — PR #5 merged 2026-12-10 20:09 UTC, commit d0517b2)
  branch: feat/b3-dispute-multisig (forked from staging @ d0517b2, rebased onto staging @ 5b712d8)
  spec: spec/ (plain Markdown; spec/dispute.md promoted from draft to the real spec)
Gates:
  build: just build
  test: just test
  lint: just -f on-chain/Justfile test   # aiken check; no separate linter in this repo
  coverage: none
Skills:
  plan: martin-plan, ponytail, contract-first, security-and-hardening
  work: + test-driven-development, incremental-implementation, git-workflow-and-versioning
  work (reused): security-and-hardening (the security trigger fires: payment logic and
    authorisation changed, so every green commit carries a rejection test), ponytail
    (Gate A at each green point), contract-first (the on-chain redeemer vocabulary and
    the off-chain encoders are one contract across both sides)
  verify: + ponytail-review (Gate B, this stage's sole ownership of the diff-level
    laziness pass), + security-and-hardening (re-read for the verification pass: the
    diff touches payment logic and authorisation, and the rejection tests were checked
    one by one). Reused from plan/work: test-driven-development (the suites it wrote
    are the evidence), git-workflow-and-versioning.
Design:
  deferred: see "Risks and triggers"
  diagnosis: see "Diagnosis" below
Handoff:
  stage: verified
  next: martin-pr drafts the PR body from the Evidence above. The branch is still local:
    nothing is pushed. Two things are worth Juan's attention before the PR —
    C1.2 (Gonzalo) lands on the same base and touches the same off-chain file, and the
    escrow's script address changed with the parameterisation, so D3b has to record it.
```

> `stage:` was `plan-awaiting-approval`; Juan approved the seven decisions of §2.5
> ("dale"), so the work stage ran from T1. The plan's task list, its ordering
> constraints and its DoD were followed as written — see "Work delta" for the
> three points where the work had to read the plan differently, and why.

---

## Work delta

Nine commits, one per task, each green on its own. The plan's ordering
constraints held: T1 before T2 before T3, and T3 + T4 + T5 in one commit.

| Commit | Task | What landed |
|---|---|---|
| `b82d1cb` | T1 | `ResolveDispute { to_landlord: Bool }` appended last to `EscrowRedeemer` (the existing constructor indices do not move); the validator rejects it for now. |
| `602fb7b` | T2 | `StartDispute` implemented: the successor sits at the escrow's own address, carries at least the spent value, and carries the same datum with the state changed. |
| `23067ab` | T3 + T4 + T5 | The validator is parameterised with the arbiter's key hash; `ResolveDispute` enforces the two-of-three quorum over distinct parties, with the recipient among the signers; the off-chain applies the same parameter in the same commit; the specs move with the code. |
| `6874a8a` | T6 | The escrow datum codec and `readEscrowState()`. |
| `d59c0ca` | T7 | The `startDispute` builder. |
| `daa02c2` | T8 | The `resolveDispute` builder and its quorum guards. |
| `8b35040` | T9 | The devnet round-trip: create → dispute → resolve 2-of-3 → payout. |
| `2c1755a` | T10 | The README's dispute section and the public export of the escrow bindings. |

**Three places where the work read the plan differently** (all deliberate, all
in the direction of less duplication and clearer failures):

1. **T6 — one codec, not two.** The plan said to port the datum codec from
   `payment.ts` into `escrow.ts`. That would have put a second address encoder
   next to the one `escrow.ts` already had (`addressToPlutusData`). The two
   were proven to agree byte for byte on the pinned Mesh version, so instead
   the codec moved to its own module, `off-chain/src/plutus-data.ts`, and both
   protocols import it. `escrow.ts` keeps its own encoder because it enforces
   a rule the generic one does not: the landlord and the tenant must be
   key-based.
2. **T7 — the guard message.** The plan's T7 red expected `startDispute` to
   throw `"the escrow is not in dispute (state: active)"`, but that message
   describes `resolveDispute`'s precondition. `startDispute` needs the escrow
   to be *active*, so it throws the mirror: `"the escrow is not active
   (state: in_dispute)"`. `resolveDispute` throws the plan's message verbatim.
3. **T7/T8 — where the transaction is asserted.** The plan's unit tests wanted
   the built transaction inspected. Building needs protocol parameters and a
   chain, so the offline unit tests cover the guards (which is where the AC
   "fail clearly with one signature" lives) and the built transaction is
   asserted on the devnet, where the test checks that the resolution declares
   exactly two required signers.

**Also moved:** `value_covers` went from `payment.ak` to the shared
`on-chain/lib/helpers.ak`. It is the same value-preservation predicate, and a
dispute must not drain the escrow either; one definition, one place.

**The security gate held.** The change touches payment logic and authorisation,
so every green commit carries a rejection test, not only a happy path: the
Aiken suite has the single-signature, unrelated-signature, wrong-recipient,
missing-payout, wrong-address and arbiter-as-landlord rejections; the off-chain
suite has the quorum guards; the devnet test has the single-signature refusal.

### Evidence (work stage, clean checkout)

```
just build  →  Summary 0 errors, 0 warnings · Bundled 10 validators · ✓ Build complete
just test   →  Summary 107 checks, 0 errors, 0 warnings
               Test Files  9 passed (9)
                    Tests  32 passed (32)
               ✓  All tests passed
```

Upstream: 90 checks / 19 tests. Here: **107 checks / 32 tests** (+17 on-chain,
+13 off-chain).

---

## 1. Context and objective

`deposit_escrow` (ticket B1) locks a tenant's security deposit and pays it to
the landlord or back to the tenant under two rules: release needs **both**
parties to sign, refund needs the tenant plus either the landlord or an expired
lease. Those rules are mutually consent only — there is no on-chain oracle for
"the tenant damaged the flat", so a landlord whose tenant refuses to sign, and a
tenant whose landlord over-charges damages, have **no way out**: the deposit is
locked forever. B3 is the escape hatch the hackathon brief asks for ("dispute
multisig (landlord + tenant + optional arbiter) for cases the contract can't
resolve on its own"): a 2-of-3 signature quorum (landlord, tenant, arbiter) that
decides where the disputed deposit goes, wired into the `StartDispute` redeemer
B1.1 left as a placeholder, with a minimal off-chain builder for the resolution
transaction. This plan decides where the money lives during a dispute, how the
2-of-3 is counted, what changes for backward compatibility, and produces the
TDD task list.

---

## 2. Design decisions

### 2.1 The decision: extend `deposit_escrow` (Option B) — CHOSEN

**The escrow validator grows a dispute flow. There is no second script, no
second address, no second policy id, and no second datum.**

- `StartDispute` moves the escrow from `Active` to `InDispute` **without moving
  any funds**: the deposit stays locked at the *same* script address, in a new
  UTxO carrying the same `EscrowDatum` with `state = InDispute`.
- A new redeemer `ResolveDispute { to_landlord: Bool }` is valid **only** from
  `InDispute` and pays the whole deposit to the landlord (`to_landlord = true`)
  or to the tenant (`to_landlord = false`).
- The 2-of-3 quorum is counted over the transaction's **required signers**
  (`tx.extra_signatories`): at least two of {landlord, tenant, arbiter} must be
  declared required signers of the transaction. The party that receives the
  deposit must be one of them.
- The **arbiter's key hash is a validator parameter** (a deployment constant),
  not a datum field: the escrow creator cannot choose or change the third
  party, so the multisig membership is fixed by the deployment.

State machine: `Active → InDispute → Released | Refunded`. One UTxO of state
throughout.

### 2.2 A vs B — criteria

| Criterion | **A: separate `dispute_resolution` validator** | **B: extend `deposit_escrow`** (chosen) |
|---|---|---|
| Deployment surface | **+1 script address**, **+1 policy id** (if it mints a dispute token) to publish on preprod (D3a) and to list in the README (D3b). The hackathon's hard requirement is *one transaction per validator*; a second address is a second thing to deploy, verify and document. | **No new address, no new policy id.** The README's address table grows by zero rows. |
| State | Split across two UTxOs: the escrow UTxO (state `InDispute`) and a "disputed funds" UTxO at the new address. The two must be kept in sync — a cross-script invariant that no single validator can enforce. | One UTxO, one datum, one state machine, one invariant set. |
| Invariant count | The escrow set **plus** the new script's set (value preserved, single state UTxO, correct payout, …) **plus** the cross-script ones ("the escrow says `InDispute` ⟺ the funds UTxO exists"). Roughly 2× the invariants of Option B. | The existing B1 set plus the dispute invariants in §4. |
| `StartDispute` mechanics | Must **move the money** to the new address (deposit → disputed-funds UTxO), which means a value-preservation check and a new min-ADA requirement. This is the exact step Option B avoids. | Moves nothing. The deposit stays where it is; only the datum's `state` changes. |
| Test cost | Every Aiken test duplicated for the second script; a devnet flow that touches two scripts; the `StartDispute → ResolveDispute` handoff needs its own test. | One validator, one devnet flow: create-deposit → start-dispute → resolve 2-of-3. |
| Fit with `spec/escrow.md` | `InDispute` becomes a *pointer* to another protocol's UTxO → `spec/escrow.md` has to describe two protocols and the seam between them. | `spec/escrow.md` gains one state and two redeemers; the dispute rules live in `spec/dispute.md` as a section of the escrow protocol. |
| Failure modes | If the disputed-funds UTxO is stranded, the deposit is lost with no recovery path; two scripts, two sets of executor budgets. | If the arbiter key is lost, the quorum degrades to landlord+tenant (still resolvable); one script, one address. |
| Effort | ~2× the on-chain work, plus a second blueprint entry and a second spec file. | ~1× the on-chain work. |
| Time fit (3 days left) | Tight. | Fits. |

**Verdict: Option B.** The deciding arguments are the deployment surface (D3a/D3b
are hard requirements and a second address is a second thing to get right in
the last three days) and the single-state-UTxO model (the deposit never leaves
the escrow address, so there is no cross-script invariant to get wrong).

**Why A is discarded, in one line:** A buys modularity we do not need (the
dispute has exactly one input — the escrow) at the price of a second address
and a split state, which is precisely what the hackathon's deployment rules
punish.

### 2.3 The critical question: how is the 2-of-3 verified?

**Answer: over `tx.extra_signatories` (the ledger's `required_signers`), declared
by the off-chain builder with Mesh's `guard.pubKey(...)` part.**

This is the riskiest technical point of the ticket, so it was resolved by
**measurement, not by reading docs**. The lane-B2 lesson (`PROYECTO.md:207-210`)
is that *"Mesh evaluates the validators locally before signing, and at that
moment `extra_signatories` is empty"*, which is why the payment schedule
authorises the tenant by **spending an input** (`on-chain/validators/payment.ak:152-159`,
`spec/payment.md:74`) instead of by signature.

That lesson is **correct but incomplete**: `extra_signatories` is empty at
local-evaluation time *only when the transaction body does not declare required
signers*. Conway's transaction body has a `required_signers` field (CDDL key
14); the ledger enforces in phase 1 that every key in it has a matching vkey
witness, and exposes that same set to the script context as `extra_signatories`.
Mesh v2 exposes it as a builder part, `guard.pubKey({ address | keyHash })`,
which writes `body.required_signers` while the body is assembled
(`@meshsdk/transaction/dist/index.cjs:2819`:
`if (requiredSigners2.length > 0) body.required_signers = requiredSigners2;`)
— i.e. **before** the local evaluator runs.

**Probe (throwaway, outside the repo: `/tmp/opencode/probe-b3/`).** A one-file
Aiken minting policy whose whole body is
`list.has(tx.extra_signatories, required)`, compiled to Plutus V3, driven from
Mesh against a live Yaci devnet:

```
[A guard.pubKey(arbiter)] BUILD OK  (local evaluation passed)
[B no guard]            BUILD FAILED
   message: mint "probe-mint": script evaluation failed: Mint[0] failed: Error evaluated
[D] missing after signing both: []
[D] SUBMITTED txHash: 6b9ce143e8f1aaab6c8e195a3fc2b18208fdcbda849bb9808a059e6d431964ed
[G] tx D outputs: [... {"unit":"7b4c…50524f4245", "policy_id":"7b4c…", "asset_name":"PROBE","quantity":"1"}]

[E] built with guard, missing before signing: [{"keyHash":"3d43…","roles":["guard"]}, …]
[E] missing after payer signs:       [{"keyHash":"3d43…","roles":["guard"]}]
[E] SUBMIT REJECTED by ledger: 1 key(s) the transaction needs have not signed it: 3d43… (guard);
    sign it, or add witnesses made elsewhere with addWitnesses; nothing was sent

[F] missing with 2 guards, payer only:  [guard 3d43…, guard b61b…, input f6a6…]
[F] missing after payer+arbiter sign:   [guard b61b…]
[F] missing after other signs:          []
[F] SUBMITTED ok, txHash: b516b0cbbf725607960e2211980caed599dddf809ef3abaea44c9f6beeecb208
```

What this establishes, point by point:

1. **Without a declared required signer, the local evaluator sees an empty
   `extra_signatories`** — B2's observation reproduces exactly. A builder that
   relies on `extra_signatories` and forgets the guard fails at build time with
   a script error.
2. **With `guard.pubKey`, the local evaluator sees the required signers**, the
   build succeeds, and the transaction lands on chain. The same mechanism was
   exercised with a `VerificationKeyHash` validator parameter applied through
   `applyParamsToScript(code, [builtinByteString(vkh)], "JSON")` — i.e. exactly
   the parameterisation Option B needs.
3. **The ledger enforces the signatures.** A transaction whose declared
   required signer did not sign is refused before submission by Mesh
   (`missing`) and would be refused in phase 1 by the ledger.
4. **Several required signers compose**: two guards ⇒ two required signatures,
   both collected, then submitted successfully.
5. **A party that merely pays the fee is not a signatory.** Only keys declared
   in `required_signers` appear in `extra_signatories`. Therefore the quorum
   **must** be expressed as declared required signers — which is exactly what
   the off-chain builder must do, and what makes the "single signature"
   rejection testable.

**Therefore: option (a) with a declared-signer builder, not option (b).**
Option (b) (each party spends an input) is the wrong semantics for a dispute
resolution: it would force the landlord, the tenant *and* the arbiter to each
contribute value to the transaction, and an arbiter who holds no ADA at that
moment could not participate at all. The input-spend pattern stays exactly
where it belongs — authorising a party that must *pay* (the payment schedule,
`payment.ak:152-159`).

| | (a) `extra_signatories` | (b) inputs spent | (c) combination |
|---|---|---|---|
| Verdict | **chosen** | rejected | rejected |
| Why | the parties sign *the same* transaction; no value contribution needed; the arbiter may hold no funds; the ledger enforces the witness | forces every participant to spend ADA; wrong semantics for arbitration; an idle arbiter could not sign | adds a second authorisation channel to test and document for no gain |

### 2.4 Two consequences that fall out of (a) and must be written down

- **The quorum counts *declared required signers*, not "whoever signed".** A
  party that signs because it owns an input (e.g. it pays the fee) is *not* in
  `extra_signatories` and does not count toward the 2-of-3. The off-chain
  builder must therefore declare exactly the two chosen parties with
  `guard.pubKey`, and nothing else may be counted.
- **`StartDispute` needs one party to declare itself**, but the *validator*
  asks "is the landlord or the tenant among the required signers?". The builder
  declares only the opener.

### 2.5 The seven questions, answered

| # | Question | Answer |
|---|---|---|
| 1 | Deposit only, or the payment schedule too? | **Deposit only.** The payment schedule has no locked funds to dispute: rent already flowed to the landlord, so "the disputed funds" do not exist, and clawing back past payments would need a mechanism (reversing an append-only history) that is a different ticket. The schedule's `StartDispute` stays a rejected placeholder (`payment.ak:140`, `spec/payment.md:76`), and `spec/payment.md` says so explicitly. |
| 2 | Who may open a dispute, and under what conditions? | **Either the landlord or the tenant, alone**, each declaring itself as a required signer. Opening moves no funds — it only freezes them and hands control to the 2-of-3 — so it cannot be used to seize anything. Requiring *both* to open it would make `StartDispute` nearly useless: any case where both agree can already be released or refunded directly. |
| 3 | What about unpaid rent while a dispute is open? | **Out of scope, explicitly.** The escrow and the payment schedule are independent protocols: an open deposit dispute does not pause the schedule, does not clear arrears, and does not change `next_due`. The tenant's arrears stay provable on-chain through `CheckArrears` (`spec/payment.md:75`). The lease deadline in `EscrowDatum` and the schedule's `next_due` are separate clocks. |
| 4 | Is the arbiter a key address or a script? | **A key.** The quorum counts verification-key hashes among the required signers; a script has no signature and could never be counted. A script arbiter would need the input-spend mechanism, i.e. a different protocol. |
| 5 | Backward compatibility of `EscrowRedeemer`? | **`EscrowDatum` does not change** (no new field) ⇒ C1.1's `buildInitialDatum` (`off-chain/src/escrow.ts:127-135`) keeps compiling and its devnet test keeps passing unchanged. **`EscrowRedeemer` goes v1 → v2**, gaining `ResolveDispute { to_landlord: Bool }` **appended last**, so the constructor indices of `Deposit`, `ReleaseToLandlord`, `RefundToTenant`, `StartDispute` do not move. `StartDispute` changes from "always rejected" to "implemented" — a behaviour change, not an ABI change. The validator becomes **parameterised** (`arbiter: VerificationKeyHash`) ⇒ the script hash and the escrow script address change ⇒ the address recorded in the README (D3b) and in `spec/escrow.md` must be refreshed in the same commit. Order and detail in §5.4 and §7. |
| 6 | A third script, or the 2-of-3 inside the escrow validator? | **Inside `deposit_escrow`.** See the A/B table: no new address, no new policy id, one state UTxO, one invariant set, one devnet flow. |
| 7 | Minimal off-chain builder: how are the two signatures collected, and how does one signature fail clearly? | Two wallets sign **the same transaction body**. The builder declares the two chosen parties with `guard.pubKey({ keyHash })` and returns the **unsigned** tx plus the list of required signers; the caller collects the signatures (`built.sign({ signers: [a, b] })` for local wallets, or `wallet.signTx(tx, true)` + `addWitnesses` for a remote co-signer). With one signature the builder **refuses to build** with a named error: `"a dispute resolution needs 2 of the 3 parties (landlord, tenant, arbiter); got 1"`. If the guard is bypassed, the local evaluation fails; if that is bypassed too, the ledger refuses the transaction (probe [E]). |

---

## 3. On-chain model

### 3.1 Types

`on-chain/lib/escrow.ak` — `Version: 1 → 2`.

```aiken
pub type EscrowDatum {          // UNCHANGED — same fields, same order
  deposit_amount: Int,
  landlord: Address,
  tenant: Address,
  deadline: Int,
  state: EscrowState,
}

pub type EscrowState {          // UNCHANGED
  Active | Released | Refunded | InDispute
}

pub type EscrowRedeemer {       // v2 — one variant appended
  Deposit
  ReleaseToLandlord
  RefundToTenant
  StartDispute
  ResolveDispute { to_landlord: Bool }   // NEW, constructor index 4
}
```

`on-chain/validators/deposit_escrow.ak`:

```aiken
validator deposit_escrow(arbiter: VerificationKeyHash) { ... }   // NEW parameter
```

The parameter is the arbiter's key hash — a **deployment constant**. The
landlord and the tenant come from the datum (the counterparty is whoever the
creator names, exactly as today); the arbiter cannot be chosen by the escrow
creator, so the quorum membership is fixed by the deployment.

### 3.2 State machine

```
                 createDeposit (off-chain, not a spend)
                          │
                          ▼
  ┌───────────┐  StartDispute   ┌─────────────┐  ResolveDispute{to_landlord:true}   ┌──────────┐
  │   Active  │ ───────────────► │  InDispute  │ ────────────────────────────────►  │ Released │
  │           │   (either party; │             │                                  └──────────┘
  │           │    funds stay    │             │  ResolveDispute{to_landlord:false}  ┌──────────┐
  │           │    locked)       │             │ ────────────────────────────────►  │ Refunded │
  └───────────┘                  └─────────────┘                                  └──────────┘
        │  ReleaseToLandlord (both parties sign)   ─────────────────────────────────►  terminal
        │  RefundToTenant  (tenant signs; lease ended OR both parties sign) ───────►  terminal
```

`Active → InDispute` moves no funds. `InDispute → terminal` moves the whole
deposit to one party. `Released` / `Refunded` are terminal: every redeemer is
rejected from them.

### 3.3 Rules per redeemer

| Redeemer | From | To | Rules enforced |
|---|---|---|---|
| `Deposit` | — | — | Always rejected as a spend redeemer. Unchanged (`deposit_escrow.ak:72`). |
| `ReleaseToLandlord` | `Active` | terminal | Both landlord and tenant among the required signers, **and** the landlord is paid ≥ `deposit_amount` (summed across outputs). Unchanged (`deposit_escrow.ak:88-95`). |
| `RefundToTenant` | `Active` | terminal | The tenant is among the required signers, **and** (the validity range is entirely after `deadline` **or** the landlord also signed), **and** the tenant is paid ≥ `deposit_amount`. Unchanged (`deposit_escrow.ak:101-110`). |
| `StartDispute` | `Active` | `InDispute` | **NEW.** (1) The landlord **or** the tenant is among the required signers. (2) Exactly one output sits at the spent input's script address, carries **at least the spent value**, and carries an inline `EscrowDatum` equal to the old one with `state = InDispute` (every other field unchanged). No funds leave the script address. |
| `ResolveDispute { to_landlord }` | `InDispute` | terminal | **NEW.** (1) The state is `InDispute`. (2) **At least two** of {landlord, tenant, arbiter} are among the required signers (counted over distinct parties). (3) **The party that receives the deposit is one of those two** — `to_landlord = true` requires the landlord to be a signatory; `to_landlord = false` requires the tenant. (4) That party is paid ≥ `deposit_amount`. |
| `StartDispute` from `InDispute` / `Released` / `Refunded` | — | — | Rejected (the state precondition). |
| `ResolveDispute` from `Active` | — | — | Rejected: there is no dispute to resolve. |
| `ReleaseToLandlord` / `RefundToTenant` from `InDispute` | — | — | Rejected: the state precondition is `Active` (unchanged). A dispute is exited through `ResolveDispute`, which is the 2-of-3 path. |

**Two rules need a word of explanation.**

*Rule (2) of `ResolveDispute` — the quorum.* "At least two of the three
parties" is counted over **distinct parties**, so a deployment whose arbiter
happens to equal the landlord must not count the same key twice. The validator
compares distinct key hashes.

*Rule (3) — the recipient must sign.* This keeps the invariant the escrow
already holds ("money only moves to a party that signed": `ReleaseToLandlord`
requires the landlord's signature, `RefundToTenant` the tenant's). Without it,
`tenant + arbiter` could redirect the deposit to the landlord and
`landlord + arbiter` could redirect it to the tenant without the recipient ever
consenting. With it, a resolution is always "the winner **plus** one other
party". The alternative (the recipient need not sign) was rejected: it breaks
an existing B1 invariant for no gain, because the party that would be "pushed"
the money is the one that would never ask for it.

### 3.4 Illustrative Aiken (sketch, not the implementation)

```aiken
validator deposit_escrow(arbiter: VerificationKeyHash) {
  spend(datum: Option<EscrowDatum>, redeemer: EscrowRedeemer,
        _own_ref: OutputReference, self: Transaction) {
    expect Some(d) = datum
    when redeemer is {
      ReleaseToLandlord -> validate_release(d, self)
      RefundToTenant -> validate_refund(d, self)
      Deposit -> False
      StartDispute -> validate_start_dispute(d, self)
      ResolveDispute { to_landlord } -> validate_resolve(d, to_landlord, arbiter, self)
    }
  } else(_) { fail }
}

/// The key hash of a key-based party, if it has one.
fn party_vkh(party: Address) -> Option<VerificationKeyHash> {
  when party.payment_credential is {
    VerificationKey(vkh) -> Some(vkh)
    _ -> None
  }
}

/// How many of {landlord, tenant, arbiter} are among the required signers.
fn approvals(d: EscrowDatum, arbiter: VerificationKeyHash, self: Transaction) -> Int {
  let s = self.extra_signatories
  let l = list.any(party_vkh(d.landlord), fn(v) { list.has(s, v) })
  let t = list.any(party_vkh(d.tenant), fn(v) { list.has(s, v) })
  let a = list.has(s, arbiter)
  // distinct parties: the arbiter must not double-count a party
  let arbiter_is_landlord = party_vkh(d.landlord) == Some(arbiter)
  let arbiter_is_tenant = party_vkh(d.tenant) == Some(arbiter)
  (if l { 1 } else { 0 }) + (if t { 1 } else { 0 })
    + (if a && !arbiter_is_landlord && !arbiter_is_tenant { 1 } else { 0 })
}
```

`validate_start_dispute` needs the successor-output check, which the current
validator does not have at all (it only checks `paid_to`, `deposit_escrow.ak:126-130`):

```aiken
fn validate_start_dispute(d: EscrowDatum, self: Transaction) -> Bool {
  and {
    d.state == Active,
    signed_by(self, d.landlord) || signed_by(self, d.tenant),
    // exactly one successor at the same script address, same value or more,
    // carrying the same datum with state = InDispute
    ...
  }
}
```

The successor check needs the spent input's own address, so the validator must
find its own input (`find_input(self.inputs, own_ref)`) — the payment validator
already does exactly that (`payment.ak:78-80`).

---

## 4. Invariants

Numbered in the style of `spec/escrow.md:58-70` and `spec/payment.md:104-129`.

| # | Invariant | Where it is guaranteed |
|---|---|---|
| 1 | **A dispute moves no funds.** `StartDispute` produces a successor output at the *same* script address carrying at least the spent value; the deposit never leaves the escrow address during a dispute. | `validate_start_dispute`: successor output at the own address with value ≥ the spent value |
| 2 | **The state is single-valued.** There is exactly one escrow UTxO; the successor of `StartDispute` is the only output at the script address and its datum equals the old one with `state = InDispute` (amount, landlord, tenant, deadline unchanged). | `validate_start_dispute`: exactly one output at the own address, inline datum == expected |
| 3 | **Only `ResolveDispute` moves a disputed deposit.** From `InDispute`, `ReleaseToLandlord` and `RefundToTenant` are rejected (state precondition `Active`). | `validate_release` / `validate_refund`: `datum.state == Active` |
| 4 | **Two of three.** A resolution is valid only if at least two of {landlord, tenant, arbiter} are among the transaction's required signers. | `validate_resolve`: `approvals >= 2` over `self.extra_signatories` |
| 5 | **The recipient consents.** The party that receives the deposit is one of the required signers. | `validate_resolve`: recipient ∈ signers |
| 6 | **The quorum is fixed by the deployment.** The arbiter is a validator parameter; the escrow creator cannot choose or change it. | `validator deposit_escrow(arbiter: VerificationKeyHash)` |
| 7 | **Only the two parties can open a dispute.** `StartDispute` requires the landlord or the tenant among the required signers. | `validate_start_dispute`: `signed_by(landlord) || signed_by(tenant)` |
| 8 | **The deposit is paid out at most once.** Carried over from B1: every payout redeemer consumes the one escrow UTxO. | one escrow UTxO; terminal states reject every redeemer |
| 9 | **Arbitration replaces unanimity once contested.** Deliberate trade-off, to be stated in `spec/escrow.md`: while an escrow is `InDispute`, the arbiter's signature can substitute for the counterparty's. | consequence of invariants 4-5 |
| 10 | **Key-based parties only.** A script-controlled landlord or tenant can never satisfy a signature check and can never count toward the quorum. | `party_vkh` returns `None` for script credentials (unchanged from `signed_by`, `deposit_escrow.ak:116-121`) |

---

## 5. Transactions

### 5.1 Create the dispute (`StartDispute`)

| | |
|---|---|
| **Inputs** | The escrow UTxO (state `Active`). Plus a funding input from the opener's wallet (fee). |
| **Required signers** | The opener: the landlord **or** the tenant (one key). |
| **Outputs** | Exactly one output at the escrow's script address, value ≥ the spent UTxO's value, inline datum `EscrowDatum { deposit_amount, landlord, tenant, deadline, state: InDispute }`. Change output to the opener. |
| **Redeemer** | `StartDispute` |
| **Net effect** | The deposit stays locked; the escrow moves to `InDispute`; control moves from "both parties" to "two of three". |

### 5.2 Resolve the dispute (`ResolveDispute`)

| | |
|---|---|
| **Inputs** | The escrow UTxO (state `InDispute`). Plus a funding input (fee) from whoever pays. |
| **Required signers** | Exactly two of {landlord, tenant, arbiter}, **including the recipient**. |
| **Outputs** | The whole `deposit_amount` to the recipient (landlord if `to_landlord = true`, tenant otherwise). Change output to the fee payer. |
| **Redeemer** | `ResolveDispute { to_landlord }` |
| **Net effect** | The escrow ends; the deposit is paid out. There is no successor state output — the escrow is over. |

### 5.3 The other redeemers are untouched

`ReleaseToLandlord` and `RefundToTenant` keep their current inputs, outputs and
redeemers, and their "both parties sign" / "lease ended" rules. B3 does not
touch them — it only adds the dispute path around them.

### 5.4 What changes for the existing consumers (compatibility)

| Consumer | Impact | Action |
|---|---|---|
| `off-chain/src/escrow.ts` — `buildInitialDatum` (C1.1) | **None.** The datum type and its field order are unchanged. | none |
| `off-chain/src/escrow.ts` — `assertValidInitialDeposit` | **None.** | none |
| `off-chain/src/escrow.ts` — `scriptAddress` | **Changes.** The validator is parameterised, so the address is now `applyParamsToScript(code, [arbiterVkh])` → a different script hash and a different address. | apply the parameter in the same commit that parameterises the validator |
| `off-chain/src/escrow.integration.test.ts` | **Stays green**: it compares the UTxO's address with `contract.scriptAddress` (`escrow.integration.test.ts:140`), which is derived, not hard-coded. | none |
| `blueprint/plutus.json` | The escrow validator's schema changes (one more redeemer variant) and its code becomes a parameter template. | regenerated by `just build`; never committed |
| `spec/escrow.md` | "Unparameterized" (`spec/escrow.md:26`) and "StartDispute always rejected" (`spec/escrow.md:40`) become wrong. | updated in the same commit |
| README | The escrow script address (D3b) changes. The README does not list addresses yet, so today the impact is a note; the address must be recorded when D3b lands. | record the arbiter's key hash and the derived address |
| `payment` module | **Untouched.** `PaymentRedeemer`, `PaymentDatum` and the payment validator do not change. | none |
| C1.2 (release/refund builders, not merged yet) | It will have to declare the required signers with `guard.pubKey` for the same reason B3 does — the current `signed_by` checks read `extra_signatories`, which is empty at local-evaluation time. | **Flag to Gonzalo**: C1.2 as currently specified cannot build a locally-evaluated tx. This is a pre-existing gap in B1, surfaced by B3. |

**Ordering rule (to keep every intermediate commit green):** the on-chain
parameterisation and the off-chain application of the same parameter land in
**one commit**. If the validator is parameterised without the off-chain applying
the parameter, the off-chain derives a different script address and the escrow
devnet test breaks.

---

## 6. Off-chain changes

All in `off-chain/src/escrow.ts` (the dispute *is* the escrow's lifecycle: same
script, same datum, same address — a separate `dispute.ts` would duplicate the
codec and the address derivation for no gain).

### 6.1 The contract class

```ts
export type DisputeParty = "landlord" | "tenant" | "arbiter";

export type DepositEscrowContractInput = {
  provider: DepositEscrowProvider;
  network: NetworkInput;
  wallet: TxWallet;
  /** The arbiter's key hash (28 bytes, hex) — the deployment constant that
   *  fixes the third party of the 2-of-3. Public, never a secret. */
  arbiterKeyHash: string;
};

export class DepositEscrowContract {
  // ... existing createDeposit / getEscrowUtxo ...

  /** The parameterised spend script and the address it locks deposits at. */
  getScripts(): { spendScript: string; scriptAddress: string; arbiterKeyHash: string };

  /** Build the transaction that opens a dispute. */
  startDispute(escrowUtxo: UTxO, openedBy: "landlord" | "tenant"): Promise<BuiltTx>;

  /** Build the transaction that resolves a dispute with a 2-of-3 quorum. */
  resolveDispute(
    escrowUtxo: UTxO,
    params: { toLandlord: boolean; signers: DisputeParty[] },
  ): Promise<BuiltTx>;

  /** Read the escrow's current state from the chain. */
  readEscrowState(): Promise<EscrowStateView | undefined>;
}
```

### 6.2 Guards (client-side, fail fast with a named message)

| Guard | Message it must produce |
|---|---|
| The escrow UTxO is at the escrow script address | `"the UTxO is not at the deposit_escrow script address"` |
| The UTxO carries an inline `EscrowDatum` | `"the escrow UTxO does not carry an inline datum"` |
| The state is what the action needs (`Active` for `startDispute`, `InDispute` for `resolveDispute`) | `"the escrow is not in dispute (state: active)"` |
| The arbiter key hash is 28 bytes of hex | `"arbiterKeyHash must be 28 bytes of hex"` |
| `signers` has exactly two **distinct** parties, each of them one of {landlord, tenant, arbiter} | `"a dispute resolution needs 2 of the 3 parties (landlord, tenant, arbiter); got 1"` |
| The recipient is among the signers | `"the party that receives the deposit must be one of the two who sign it"` |
| The recipient's party is a key-based address | `"the landlord/tenant must be a public-key address to be a signatory"` |

The pattern follows the existing `assertValidInitialDeposit`
(`off-chain/src/escrow.ts:106-119`) and `PaymentContract.validateTerms`
(`off-chain/src/payment.ts:409-433`): validate before building, name the
failed field in the message.

### 6.3 How the signatures are collected

1. The builder assembles the transaction parts:
   `spend.plutus({ utxo: escrowUtxo, script: { code, version: "V3" },
   redeemer: { data: mConStr(4, [toLandlord]) } })` for `ResolveDispute`,
   the payout output, and **`guard.pubKey({ keyHash })` for each of the two
   chosen parties**.
   *Redeemer constructor indices:* Aiken numbers a custom type's variants by
   declaration order, so `EscrowRedeemer` is `Deposit` 0, `ReleaseToLandlord`
   1, `RefundToTenant` 2, `StartDispute` 3, `ResolveDispute` 4 — the existing
   indices do not move, which is why the new variant is **appended last**.
   `StartDispute` is therefore `mConStr3([])` and `ResolveDispute` is
   `mConStr(4, [toLandlord])`. Note that Mesh only ships `mConStr0`…
   `mConStr3` (`@meshsdk/common/dist/index.js:1301-1317`), so index 4 needs the
   **generic** `mConStr(4, …)`, not a `mConStr4`. The same convention is
   already visible in the codebase: `payment.ts` encodes `RegisterPayment`
   (variant 0) as `mConStr0([paidAt])` and `CheckArrears` (variant 1) as
   `mConStr1([])`.
2. `builder.build(parts, { payer: wallet })` — the local evaluator now sees the
   declared required signers, so the script's `extra_signatories` checks pass
   (probe [A]).
3. The builder returns the **unsigned** transaction, like `createDeposit`
   (`off-chain/src/escrow.ts:169-185`) and `registerPayment`
   (`off-chain/src/payment.ts:491-529`) do today.
4. The caller collects the two signatures:
   `await built.sign({ signers: [walletA, walletB] })` for two local wallets, or
   `wallet.signTx(tx, true)` + `addWitnesses` for a remote co-signer. Mesh
   reports what is still missing through `built.missing` (probe [F]).
5. `await built.submit()`.

### 6.4 Reading the state

`readEscrowState()` fetches the UTxOs at the escrow address, decodes the inline
datum and returns `{ depositAmount, landlord, tenant, deadline, state,
utxo }` — `state` being one of `active | released | refunded | in_dispute`.
This is also what D1.1 (the landlord dashboard) and D2.2 (the tenant's deposit
status) will consume, so it is worth building once, here.

The datum codec is new: `escrow.ts` has `buildInitialDatum` but no decoder.
`payment.ts` already has the pattern to copy — `decodeDatum` +
`addressData`/`decodeAddress` (`off-chain/src/payment.ts:197-297`) — including
the `Option<StakeCredential>` encoding, which `mPubKeyAddress` gets wrong
(`off-chain/src/payment.ts:202-224` explains why the encoder is written by
hand). **Reuse that codec, do not write a second one.**

### 6.5 What the off-chain must *not* do

- It must not read anything from `on-chain/` — the blueprint is the contract
  (`AGENTS.md`, golden rule 1).
- It must not hard-code a connection URL — `.env` is the seam (golden rule 3).
- It must not embed the arbiter's **private** key. Only the public key hash is
  configuration; the arbiter signs with its own wallet, out of band.

---

## 7. Task list (TDD order: red → green)

Each task states the acceptance criterion that can be checked by running a
command, the files it touches, and the test that proves it. "Commit" says
which local commit the task lands in; tasks in the same commit must land
together to keep the tree green.

### T0 — Baseline (no code)

| | |
|---|---|
| **Red/green** | n/a — a baseline, not a change. |
| **Action** | `just build && just test` on `feat/b3-dispute-multisig` at `d0517b2`. |
| **Acceptance** | The full suite is green before any change. Record the output verbatim. |
| **Files** | none |
| **Measured on this branch (2026-12-10)** | `just -f on-chain/Justfile test` → `Summary 75 checks, 0 errors, 0 warnings`. `npx vitest run` with a Yaci devnet up → `Test Files 6 passed (6)`, `Tests 17 passed (17)`. |

### T1 — The redeemer vocabulary goes to v2

| | |
|---|---|
| **Red** | Add a test in `on-chain/lib/escrow.ak` that matches `ResolveDispute { to_landlord: true }` → the `when` in `describe_redeemer` (`escrow.ak:196-203`) is not exhaustive, so `aiken check` **fails** with a non-exhaustive-`when` error. |
| **Green** | Append `ResolveDispute { to_landlord: Bool }` to `EscrowRedeemer` (`escrow.ak:65-85`), add the arm to `describe_redeemer`, add `test redeemer_resolve_dispute_is_matched`, and bump the module's `Version: 1` → `Version: 2` comment. Add a placeholder arm `ResolveDispute { .. } -> False` in the validator's `when` (`deposit_escrow.ak:67-76`) so the validator still compiles — exactly the way `StartDispute` was introduced. |
| **Acceptance** | `just -f on-chain/Justfile test` (i.e. `aiken check`) is green; the new test exists; the existing `fail_start_dispute_is_rejected` test is still there. |
| **Files** | `on-chain/lib/escrow.ak`, `on-chain/validators/deposit_escrow.ak` |
| **Commit** | 1 — `feat(on-chain): add the ResolveDispute redeemer to the escrow vocabulary` |

### T2 — `StartDispute`: freeze the deposit, change the state

| | |
|---|---|
| **Red** | Write the tests first in `on-chain/validators/deposit_escrow.ak`: `success_start_dispute_by_landlord`, `success_start_dispute_by_tenant`, `fail_start_dispute_without_a_party`, `fail_start_dispute_when_already_in_dispute`, `fail_start_dispute_drops_the_deposit` (no successor output), `fail_start_dispute_when_already_released`. They fail because the validator still answers `StartDispute -> False`. |
| **Green** | Implement `validate_start_dispute` (§3.3): the state precondition, "landlord or tenant among the required signers", and the successor-output check (exactly one output at the spent input's address, value ≥ the spent value, inline datum == the old datum with `state = InDispute`). The `paid_to` helper (`deposit_escrow.ak:126-130`) is reused for the value comparison; `find_input` gives the own address. |
| **Acceptance** | `aiken check` is green and **all six new tests pass**. The old `fail_start_dispute_is_rejected` test is **replaced** by `fail_start_dispute_without_a_party` (the placeholder's rejection is no longer the expected behaviour). |
| **Files** | `on-chain/validators/deposit_escrow.ak` |
| **Commit** | 2 — `feat(on-chain): implement the escrow dispute transition` |

### T3 — `ResolveDispute`: the 2-of-3 quorum (and the validator parameter)

| | |
|---|---|
| **Red** | Write the tests first: `success_resolve_dispute_to_landlord_with_landlord_and_arbiter`, `success_resolve_dispute_to_tenant_with_tenant_and_arbiter`, `success_resolve_dispute_with_both_parties`, `fail_resolve_dispute_with_one_signature` **(the DoD's rejection case)**, `fail_resolve_dispute_when_not_in_dispute`, `fail_resolve_dispute_to_landlord_without_the_landlord`, `fail_resolve_dispute_without_payout`, `fail_resolve_dispute_to_the_wrong_address`, `fail_resolve_dispute_with_an_unrelated_signature`. They fail because the redeemer is still `False`. |
| **Green** | Parameterise the validator: `validator deposit_escrow(arbiter: VerificationKeyHash)`. Implement `validate_resolve` (§3.3): state == `InDispute`, `approvals >= 2` over distinct parties, the recipient among the signers, and the recipient paid ≥ `deposit_amount`. Add `party_vkh` / `approvals` helpers. Update **every** existing test call site to pass the arbiter parameter (`deposit_escrow.spend(arbiter_vkh, Some(datum), …)`). |
| **Acceptance** | `aiken check` is green; the nine new tests pass; **including** `fail_resolve_dispute_with_one_signature`. The old test calls all carry the new parameter. |
| **Files** | `on-chain/validators/deposit_escrow.ak` |
| **Commit** | 3 — `feat(on-chain): resolve escrow disputes with a two-of-three quorum` |

### T4 — The off-chain side keeps the same address (same commit as T3)

| | |
|---|---|
| **Why it must be in the same commit** | The validator is parameterised in T3; if the off-chain does not apply the same parameter in the same commit, the off-chain derives a **different** script address and `escrow.integration.test.ts` breaks. |
| **Red** | `escrow.integration.test.ts` compares the UTxO address with `contract.scriptAddress`; with the parameter applied on both sides the test stays green — the red here is the *absence* of the parameter: without it the on-chain script at the off-chain address is a different (unparameterised) script. Add an assertion that the derived script is the parameterised one. |
| **Green** | `getDepositEscrowValidator` keeps returning the raw template; add `getDepositEscrowScript(blueprint, arbiterKeyHash)` that applies `applyParamsToScript(code, [builtinByteString(arbiterKeyHash)], "JSON")`. `DepositEscrowContract` takes `arbiterKeyHash` in its input, validates it (28 bytes of hex) and derives `scriptAddress` from the parameterised script. |
| **Acceptance** | `just test-off-chain` is green; the escrow devnet test still passes against the parameterised address. |
| **Files** | `off-chain/src/escrow.ts`, `off-chain/src/escrow.integration.test.ts` |
| **Commit** | 3 (same commit as T3) |

### T5 — The specification moves with the code (same commit as T3)

| | |
|---|---|
| **Action** | `spec/escrow.md`: the validator is now parameterised; `StartDispute` is implemented; `ResolveDispute` is added; the invariants table gains the dispute rows; the "InDispute is a dead end" invariant (`spec/escrow.md:67-70`) is replaced; the trade-off of invariant 9 is stated in plain words. `spec/payment.md`: the "Dispute resolution: `StartDispute` is a rejected placeholder for B3" line (`spec/payment.md:136`) is replaced by "out of scope for B3 — see `spec/dispute.md`". `spec/dispute.md`: the draft this plan ships is promoted to the real spec. |
| **Acceptance** | `grep -rn "Unparameterized\|always rejected" spec/` returns nothing that contradicts the code. |
| **Files** | `spec/escrow.md`, `spec/payment.md`, `spec/dispute.md` |
| **Commit** | 3 (same commit as T3) |

### T6 — The escrow datum codec and the state reader

| | |
|---|---|
| **Red** | `off-chain/src/escrow.test.ts` (new): `decodeEscrowDatum` returns `state: "in_dispute"` for `Constr 3 []`, `"active"` for `Constr 0 []`, and the amounts/addresses/deadline round-trip. Fails — the decoder does not exist. |
| **Green** | Port the codec pattern from `off-chain/src/payment.ts:197-297` (`addressData`, `decodeAddress`, `boolOf`, `fieldsOf`) into `escrow.ts`; add `decodeEscrowDatum` and `readEscrowState`. **Mind the `Option` tag**: Aiken's builtin `Option` encodes `Some(x)` as `Constr 0 [x]` and `None` as `Constr 1 []` (Mesh's `mSome`/`mNone`, `@meshsdk/common/dist/index.js:1351-1352`) — `payment.ts:217-223` already does this correctly; copy it, do not re-derive it. |
| **Acceptance** | `just test-off-chain` is green; the new unit tests pass; `readEscrowState()` returns `undefined` when no escrow exists (no crash). |
| **Files** | `off-chain/src/escrow.ts`, `off-chain/src/escrow.test.ts` (new) |
| **Commit** | 4 — `feat(off-chain): read the escrow state and decode its datum` |

### T7 — `startDispute` builder

| | |
|---|---|
| **Red** | Unit tests: (a) `startDispute` throws `"the escrow is not in dispute (state: active)"` when the state is `Active`; (b) it throws `"the UTxO is not at the deposit_escrow script address"` for a foreign UTxO; (c) with an `InDispute` escrow it builds a transaction whose redeemer is `StartDispute` (`mConStr3([])`) and whose output carries the same value and the `InDispute` datum. Fails — the method does not exist. |
| **Green** | `startDispute(escrowUtxo, openedBy)`: read the datum, validate the state and the address, derive the opener's key hash from the datum, build the spend with the redeemer `StartDispute`, the successor output (same address, same value, `state = InDispute` datum) and **`guard.pubKey({ keyHash: openerVkh })`**. |
| **Acceptance** | `just test-off-chain` is green; the three unit tests pass. |
| **Files** | `off-chain/src/escrow.ts`, `off-chain/src/escrow.test.ts` |
| **Commit** | 5 — `feat(off-chain): build the transaction that opens a dispute` |

### T8 — `resolveDispute` builder

| | |
|---|---|
| **Red** | Unit tests: (a) `resolveDispute` with one signer throws `"a dispute resolution needs 2 of the 3 parties (landlord, tenant, arbiter); got 1"`; (b) with two identical parties, the same error; (c) `toLandlord: true` without the landlord among the signers throws `"the party that receives the deposit must be one of the two who sign it"`; (d) with two valid distinct parties it builds a transaction whose redeemer is `mConStr(4, [true])` and whose output pays the landlord the full deposit; (e) the built transaction declares **exactly two** required signers (assert on the tx body's `required_signers`). Fails — the method does not exist. |
| **Green** | `resolveDispute(escrowUtxo, { toLandlord, signers })`: the guards of §6.2; map the party names to key hashes (landlord/tenant from the datum, arbiter from the constructor); build the spend with the redeemer `ResolveDispute { to_landlord }` (`mConStr(4, [toLandlord])` — the generic constructor, see §6.3), the payout output (the whole `deposit_amount` to the recipient) and two `guard.pubKey({ keyHash })` parts. |
| **Acceptance** | `just test-off-chain` is green; the five unit tests pass, including the single-signature rejection. |
| **Files** | `off-chain/src/escrow.ts`, `off-chain/src/escrow.test.ts` |
| **Commit** | 6 — `feat(off-chain): build the two-of-three dispute resolution transaction` |

### T9 — The devnet round trip (the DoD's evidence)

| | |
|---|---|
| **Red** | `off-chain/src/dispute.integration.test.ts` (new): the full flow — create deposit → open dispute → resolve 2-of-3 → assert the payout — plus the negative case: build a resolution with a single declared signer and assert it is refused. It fails: nothing exists yet. |
| **Green** | The test uses three wallets (tenant, landlord, arbiter) funded from the Yaci faucet, exactly like `escrow.integration.test.ts:81-113`. The positive case signs with two wallets and asserts the recipient's balance grew by the deposit. The negative case asserts the **builder** refuses (and, if the guard is bypassed, that the local evaluation fails). |
| **Acceptance** | With a devnet up: the integration test passes and the suite is green end to end. Without a devnet: the test skips, like the existing ones (`escrow.integration.test.ts:25`). |
| **Files** | `off-chain/src/dispute.integration.test.ts` (new) |
| **Commit** | 7 — `test(off-chain): exercise the two-of-three dispute on a devnet` |
| **Operational note** | When the devnet is down, the failure message is **`ReferenceError: XMLHttpRequest is not defined`**, not "connection refused": Mesh's `parseHttpError` (`@meshsdk/provider/dist/index.js:6-21`) dereferences `XMLHttpRequest` while formatting a network error, which does not exist in Node. Do not chase that message — check that the devnet is up (`curl http://localhost:8080/api/v1/blocks/latest`). Pre-existing, not B3's bug. |

### T10 — The README and the deployment constant

| | |
|---|---|
| **Action** | README: a "Disputes (B3)" section next to the periodic-payments one — the escrow's dispute flow, the arbiter's key hash, the derived escrow script address, and the note that the arbiter is a deployment constant. Record the arbiter's **public** key hash only; the private key never enters the repo. Export `escrow.ts` from `off-chain/src/index.ts` (it is currently not part of the public surface — `index.ts:9-10` exports only `contract.js` and `payment.js`) so the frontend (D1.1, D2.2) can consume the state reader. |
| **Acceptance** | `grep -rn "ed25519_sk\|mnemonic" README.md off-chain/src/` finds no secret. `npm run typecheck` is green. |
| **Files** | `README.md`, `off-chain/src/index.ts` |
| **Commit** | 8 — `docs: document the dispute flow and export the escrow bindings` |

### T11 — Full verification

| | |
|---|---|
| **Action** | `just build && just test` on a clean checkout of the branch, with a devnet up for the integration part. |
| **Acceptance** | Green, with the output pasted verbatim into the PR body (per rule 6: no invented evidence). |
| **Commit** | — |

### Ordering constraints (do not break these)

1. **T3 + T4 + T5 land together** (on-chain parameterisation, off-chain
   parameter application, spec). Splitting them leaves the off-chain pointing at
   the wrong script address for at least one commit.
2. **T1 before T2 before T3**: each is independently green.
3. **T6 before T7 before T8**: the builders need the codec and the state reader.
4. Nothing pushes, nothing opens a PR — the lane rules.

---

## 8. Definition of Done

The ticket's DoD, plus how each acceptance criterion is checked.

### The ticket's DoD

> - On-chain + off-chain code committed.
> - At least one test or manual check of a successful 2-of-3 resolution and a
>   rejection with a single signature.

**How it is verified**

| Requirement | Evidence |
|---|---|
| On-chain code | `on-chain/lib/escrow.ak` (v2), `on-chain/validators/deposit_escrow.ak` (`StartDispute`, `ResolveDispute`, the `arbiter` parameter) |
| Off-chain code | `off-chain/src/escrow.ts` (`getDepositEscrowScript`, `startDispute`, `resolveDispute`, `readEscrowState`, the datum codec) |
| A successful 2-of-3 resolution | Aiken: `success_resolve_dispute_to_landlord_with_landlord_and_arbiter` + `success_resolve_dispute_to_tenant_with_tenant_and_arbiter`; devnet: the T9 round trip, asserting the recipient's balance grew by `deposit_amount` |
| A rejection with a single signature | Aiken: `fail_resolve_dispute_with_one_signature`; off-chain: `resolveDispute` throws `"a dispute resolution needs 2 of the 3 parties …; got 1"`; devnet: the negative case in T9 |
| Spec and code together | `spec/escrow.md` + `spec/dispute.md` updated in the same commit as the code |

### The ticket's acceptance criteria

| AC | Verified by |
|---|---|
| "The validator only allows spending the disputed funds with at least 2 of the 3 possible signatures" | `fail_resolve_dispute_with_one_signature` (red), `success_resolve_dispute_*` (green), the quorum counted over `extra_signatories` = the ledger's `required_signers` |
| "Integrates with B1's state (deposit in dispute) consistently with the `StartDispute` redeemer left as a placeholder in B1.1" | `StartDispute` moves `Active → InDispute` without moving funds (invariant 1), `ResolveDispute` moves `InDispute → terminal`; `spec/escrow.md` updated in the same commit; `EscrowDatum` unchanged so C1.1 keeps working |
| "Minimal off-chain builder to construct the dispute-resolution tx" | `off-chain/src/escrow.ts::resolveDispute` + its unit tests + the devnet round trip |

---

## 9. Risks and triggers

| # | Risk | Why it matters | Mitigation / trigger |
|---|---|---|---|
| R1 | **The quorum is counted over required signers, not "whoever signed".** A builder that forgets `guard.pubKey` builds a transaction whose local evaluation fails with an opaque script error. | The failure mode is confusing (probe [B] shows the message: `script evaluation failed: Mint[0] failed: Error evaluated`). | The builder always emits the guard parts; the off-chain unit test asserts the built body's `required_signers` (T8e). Trigger: if the error message proves too opaque in practice, add a pre-build check that the guard parts are present. |
| R2 | **Parameterising the validator changes the escrow script address.** Anything that recorded the old address (a preprod deployment, the README when D3b lands) becomes stale. | A deposit locked at the old address would be unreachable by the new script. | Nothing is deployed on preprod yet (D3a is Phase 4). Land T3+T4 together; record the new address in the README and in `spec/dispute.md` immediately. Trigger: if a preprod deployment of the old escrow exists when this branch merges, redeploy and re-fund before the deadline. |
| R3 | **The arbiter's key hash must be identical on-chain (the parameter) and off-chain (the constructor argument).** A mismatch silently derives a different address, and funds sent there would sit at an address with no script. | A wrong address is a silent fund loss. | The off-chain derives the address from the blueprint + the parameter, so the two sides cannot drift *within* the off-chain code; the on-chain side only differs if the deployment used another value. Mitigate by recording the (arbiter vkh → escrow address) pair in `spec/dispute.md` and the README, and by a unit test asserting the derived address for the published arbiter key hash. Trigger: if the team wants the arbiter configurable per deployment, move it to a documented `.env` key and add a startup check. |
| R4 | **Once an escrow is `InDispute`, the arbiter's signature can replace the counterparty's** (invariant 9). The tenant's deposit is no longer protected by "the landlord must also sign". | A real weakening of B1's guarantee, and a reviewer will notice. | Stated explicitly in `spec/escrow.md` and in the plan. It is the *point* of the ticket: the alternative is a deposit locked forever. Trigger: if the hackathon reviewers read it as a regression, offer the stricter variant — `ResolveDispute` to the tenant additionally requires the lease to have ended — as a one-line validator change. |
| R5 | **C1.2 (release/refund builders) has the same `extra_signatories` problem** and is not merged yet. B3's T3 changes the validator's shape under it. | Two lanes touching the same validator in parallel. | The branch is rebased on `staging` before the PR; C1.2's builder must use `guard.pubKey` for the same reason. **Flag to Juan and Gonzalo in the plan's approval request.** Trigger: if C1.2 merges first, rebase and reconcile before continuing. |
| R6 | **A dispute with no arbiter available can still deadlock** if both parties refuse to sign. | The deposit stays locked in `InDispute`. | Not a bug: with the arbiter configured, 2-of-3 always has a path. The README must state that the arbiter's key must be held by someone. Trigger: if the arbiter key is lost, the quorum degrades to landlord+tenant — the deposit is then resolvable only by mutual consent, which is B1's original rule. Document it. |
| R7 | **Scope creep towards the payment schedule** (`StartDispute` in `payment.ak`). | The schedule has no locked funds; a dispute there means clawing back rent already paid — a different protocol. | Explicitly out of scope (§10), stated in `spec/payment.md`. Trigger: if the team wants "the schedule can be frozen", that is a new ticket with its own datum field, not a B3 extension. |
| R8 | **Time.** Three days left, and B3 touches the validator, the off-chain builder, the spec and the README. | The hackathon's deadline is hard. | The plan is ordered so that T1+T2 (a working `StartDispute`) already produce a shippable slice, and T3 (the quorum, the DoD's core) is the second. If time runs out, ship T1-T5 + the Aiken tests: the DoD's "test of a successful 2-of-3 resolution and a rejection with a single signature" is satisfied by the Aiken tests alone. Trigger: if the off-chain builder is at risk, cut T6-T9 and say so in the PR — the ticket's DoD explicitly allows "one test **or** manual check". |
| R9 | **The gift-card example still ships** (`on-chain/validators/giftcard.ak`, `off-chain/src/contract.ts`) and appears in the blueprint. | The hackathon judges the submitted repo; a template example dilutes it. | Not B3's job. Flagged for a separate cleanup ticket before the final commit. Trigger: before the final submission commit. |
| R10 | The `Address` encoding is subtle: Aiken's builtin `Option` encodes `Some(x)` as `Constr 0 [x]` and `None` as `Constr 1 []` — the opposite of Plutus's `Maybe`. The escrow encodes with Mesh's `mPubKeyAddress` (`escrow.ts:83-98`), the payment module by hand (`payment.ts:202-224`), and `paid_to` compares **whole** addresses (`deposit_escrow.ak:126-130`). | A new decoder that gets the `Option` tag backwards would break every payout comparison, and the failure would only show up in the T9 round trip. | **Checked during planning: the two encoders agree** — Mesh's `mSome = mConStr0([value])` / `mNone = mConStr1([])` (`@meshsdk/common/dist/index.js:1351-1352`) is exactly what `payment.ts:217-223` writes, and `payment.ts`'s decoder has been exercised on the devnet. So the risk is a *new* mistake, not an existing one: T6 must reuse the **payment** codec verbatim rather than write a third encoder, and T9's round trip is the check. Trigger: if T9 fails on a payout comparison, extract the codec into one shared module and delete the duplicates. |

---

## 10. Out of scope

1. **The payment schedule's dispute flow.** `payment.ak`'s `StartDispute` stays a
   rejected placeholder. The rent has already been paid; there are no locked
   funds to dispute.
2. **Partial / split resolutions.** `ResolveDispute` moves the **whole**
   deposit to one party. A damages split ("70% to the tenant, 30% to the
   landlord") is the realistic dispute outcome and is *not* in this ticket.
   *Trigger:* if the demo needs a split, the generalisation is
   `ResolveDispute { landlord_lovelace: Int }` with the tenant taking the
   remainder — one extra field, one extra sum check. Note the consequence: a
   split pays both parties, so **both** must sign, and the arbiter can no
   longer force an outcome. That is the real reason to defer it.
3. **The lease deadline inside `InDispute`.** The tenant's "the lease ended, give
   my deposit back" path is blocked while the escrow is in dispute; only the
   2-of-3 resolves it. *Trigger:* if the demo stalls in `InDispute` for want of
   a second signature, allow the tenant a single-signature refund once
   `validity_range` is entirely after `deadline` (mirroring `RefundToTenant`).
4. **A script-based arbiter.** Key only (§2.5, question 4).
5. **A per-lease arbiter.** The arbiter is one protocol-level deployment
   constant, not a datum field. *Trigger:* if a market needs per-lease
   arbitrators, the arbiter moves into the datum — and the multisig then
   becomes tamperable by the escrow creator, which is a downgrade.
6. **An on-chain damages oracle.** There isn't one and there won't be; the
   arbiter's signature is the substitute.
7. **C1.2 (the release/refund builders) and C1.3.** Not B3's tickets. B3 only
   flags that they must declare their required signers with `guard.pubKey`.
8. **The frontend (D1.1 / D2.2).** B3 provides `readEscrowState()` for them.
9. **A migration for a preprod escrow locked at the old, unparameterised
   address.** Nothing is deployed yet (R2).

---

## 11. Open questions for Juan (approval list)

| # | Decision to approve | Recommendation |
|---|---|---|
| Q1 | Option B (extend `deposit_escrow`) over Option A (a second validator). | **B** — no new address or policy id, one state UTxO, fits the three days left. |
| Q2 | The 2-of-3 is counted over the transaction's **required signers** (`extra_signatories`), declared by the builder with `guard.pubKey` — not over the parties' spent inputs. | **Required signers.** Proven by probe: the local evaluator sees them, the ledger enforces the witnesses, and the arbiter needs no ADA. |
| Q3 | The arbiter is a **validator parameter** (deployment constant), not a datum field. Consequence: the escrow script address changes. | **Parameter.** The escrow creator must not be able to pick the third party. |
| Q4 | Either the landlord **or** the tenant may open a dispute, alone; it moves no funds. | **Either one.** Requiring both would make the dispute path near-useless. |
| Q5 | The recipient must be one of the two signers ("the winner **plus** one other"). | **Yes.** Keeps B1's "money only moves to a party that signed" invariant. |
| Q6 | Scope: the **deposit only**; the payment schedule's `StartDispute` stays rejected. | **Deposit only.** The schedule has no locked funds to dispute. |
| Q7 | The arbiter is a **key** address; the whole deposit goes to one side (no split). | **Key; no split.** A split would require both parties to sign and would neutralise the arbiter. |

---

## Appendix — evidence log

**Files read** (all under `/tmp/opencode/lane-b` unless noted):

`on-chain/lib/escrow.ak`, `on-chain/lib/helpers.ak`, `on-chain/lib/payment_types.ak`,
`on-chain/lib/payment_helpers.ak`, `on-chain/validators/deposit_escrow.ak`,
`on-chain/validators/payment.ak`, `off-chain/src/escrow.ts`,
`off-chain/src/payment.ts`, `off-chain/src/contract.ts`, `off-chain/src/node.ts`,
`off-chain/src/index.ts`, `off-chain/src/escrow.integration.test.ts`,
`spec/escrow.md`, `spec/payment.md`, `README.md`, `CONTRIBUTING.md`,
`AGENTS.md`, `PROYECTO.md` (§6.3, §14), `Justfile`, `on-chain/Justfile`,
`off-chain/Justfile`, `devnet/Justfile`, `devnet/scripts/devnet-test.sh`,
and `/home/jmcanguillen/Downloads/RentChain — Requirements Specification.md` (§B3, §C3).

**Tooling inspected**: `@meshsdk/core@2.0.1` → `@meshsdk/transaction@2.0.1`
(`guard.pubKey`, `required_signers` in the assembled body at
`dist/index.cjs:2819`), `@meshsdk/core-cst@2.0.1` (`OfflineEvaluatorScalus`),
`scalus@1.5.0`.

**Commands run**

```bash
just build-on-chain                              # 0 errors, 0 warnings; blueprint/plutus.json written
aiken build   (in /tmp/opencode/probe-b3/aiken)   # the one-file probe policy
yaci-devkit up --enable-yaci-store                # local devnet for the probe
node /tmp/opencode/probe-b3/probe.mjs             # probe A/B/C/D
node /tmp/opencode/probe-b3/probe2.mjs            # probe E/F/G
```

**Probe location**: `/tmp/opencode/probe-b3/` — a throwaway directory outside
the repository. It contains a one-file Aiken policy
(`list.has(tx.extra_signatories, required)`), two Mesh driver scripts and a
devnet log. **Nothing in it is committed**; it exists only to produce the
evidence quoted in §2.3.

---

## Verification (stage 3 — `martin-verify`)

Verified by the **execution agent** on 2026-12-10, against the branch
`feat/b3-dispute-multisig` at `8bcd81e`, on a **clean checkout** in a
throwaway worktree (`/tmp/opencode/gate-b3b`). Every gate below was run in
this session **after the last edit**; nothing is carried over from an earlier
run.

### Gates (source: this state file's `Gates:` block)

The project has no `.claude/verify.sh`, no `.claude/repos.json` and no
`.github/workflows` — the commands come from the state file, which took them
from the root `Justfile` and the component `Justfile`s.

| Gate | Command | Result |
|---|---|---|
| build | `just build` | `Summary 0 errors, 0 warnings` · `Bundled 10 validators from blueprint.` · `✓ Build complete` |
| test | `just test` | `Summary 107 checks, 0 errors, 0 warnings` (Aiken) · `Test Files 9 passed (9)` · `Tests 32 passed (32)` · `✓ All tests passed` — exit 0 |
| lint | `just -f on-chain/Justfile test` (aiken check) | `Summary 107 checks, 0 errors, 0 warnings` |
| coverage | — | **SKIPPED**: the repo has no coverage script and `@vitest/coverage-v8` is not installed (`MISSING DEPENDENCY`). Nothing to report. |

The test gate ran against a **real ephemeral Yaci devnet**, not a skip: the
run shows the indexer serving the chain and all four integration suites
exercising it (`payment.api`, `lease.combined`, `dispute`, `escrow`,
`payment`, `contract`).

### Evidence / curls

The dispute flow was driven against a **persistent** Yaci devnet (the same
`just -f devnet/Justfile dev` the team uses) and read back through the
indexer's Blockfrost-compatible API. The driver script lived in the throwaway
worktree and was deleted afterwards; nothing of it is committed.

Addresses and hashes from that run:

```
escrow script address : addr_test1wpupjculy8r2v3errv5exu3wtrcfp5p925luhnewj8yyzwqcqj6kx
tenant                : addr_test1qpw5l2g9cdlfha9229vz2rptqyvgktm5lwv97qnwcak7zdl2503uav4hepl5u3vev3e6h2d5cq5k652q4jlk2jpadymscr0sw3
landlord              : addr_test1qztlncz45dahw9seff0tczxm8gdmhpq55xdu9an8a0uadesynsdlgxn90td3c0cuen2vjs0hyl4qug5tar9xgnz5ssfquxg7uf
arbiter               : addr_test1qpxxh3nnwtsvzkl33tqmc252q5pan0ewzkmd3wf9ccdshjva4czwl4rmxzx3cgnt8s573nneqe7jyz4gvgcldcca54hqrnfcy5
arbiter key hash      : 4c6bc67372e0c15bf18ac1bc2a8a0503d9bf2e15b6d8b925c61b0bc9
landlord key hash     : 97f9e055a37b7716194a5ebc08db3a1bbb8414a19bc2f667ebf9d6e6
tenant key hash       : 5d4fa905c37e9bf4aa5158250c2b01188b2f74fb985f026ec76de137
```

**1. The dispute transaction — the deposit does not move.**

```bash
curl -s -w "\nHTTP %{http_code}\n" \
  "http://localhost:8080/api/v1/txs/e23ddad4f27423c527c9c5addb1b16f41fa1bf4da32a522df0d38cc1ce5edb0f"
```
Observed: `HTTP 200`, `block_height: 49`, `invalid: false`. Its first output is
the escrow's own script address, carrying `lovelace=50000000` — the same
amount the tenant locked — with the inline datum decoded as:

```
fields = 5 | deposit_amount = 50000000 | landlord = 97f9e055... | tenant = 5d4fa905...
         | deadline = 1893456000000 | state = Constr 3  (3 = InDispute)
```

**2. The resolution transaction — two signatures, and the whole deposit moves.**

```bash
curl -s -w "\nHTTP %{http_code}\n" \
  "http://localhost:8080/api/v1/txs/f25a11c044d70ddf7cc6f405de594cdb41dbbabd777ef90ef275dddd5ed312d9"
```
Observed: `HTTP 200`, `block_height: 50`, `invalid: false`, two outputs:

```
addr_test1qztlncz45...  lovelace=50000000      <- the landlord, the whole deposit
addr_test1qpw5l2g9cd...  lovelace=9949211903    <- the tenant's change
```

The transaction body declared **exactly two** required signers — the landlord's
and the arbiter's key hash. The tenant signed as the fee payer and is **not**
among them: the quorum counts the declared signers, not everybody who signed.

**3. The escrow is over.**

```bash
curl -s -w "\nHTTP %{http_code}\n" \
  "http://localhost:8080/api/v1/addresses/addr_test1wpupjculy8r2v3errv5exu3wtrcfp5p925luhnewj8yyzwqcqj6kx/utxos"
```
Observed: `HTTP 200`, **0 UTxOs** at the escrow's address.

**4. The landlord got the money.**

```bash
curl -s -w "\nHTTP %{http_code}\n" \
  "http://localhost:8080/api/v1/addresses/addr_test1qztlncz45dahw9seff0tczxm8gdmhpq55xdu9an8a0uadesynsdlgxn90td3c0cuen2vjs0hyl4qug5tar9xgnz5ssfquxg7uf/utxos"
```
Observed: `HTTP 200`, 1 UTxO, `lovelace total: 50000000`, from the resolution
tx `f25a11c044...`.

### Gate B — the laziness pass (sole owner: this stage)

`ponytail-review` over the full diff `origin/staging..8bcd81e`:

```
LAZINESS GATE
  cut: off-chain/src/escrow.ts:L367-374   # keyHashOf duplicated keyHashOfParty; startDispute's
                                           # opener is already a party name -> one helper
  cut: on-chain/validators/deposit_escrow.ak:L234-239
                                           # signed_by and party_vkh both read
                                           # party.payment_credential -> one helper
  uncut: 0
  deferred from stage 1: 0
net: -10 lines possible
```

Both cuts were **applied** before stage 4 (`8bcd81e`, "refactor: cut the
duplication the laziness gate found"); neither changes behaviour, and the
gates were re-run afterwards. `cut` was 2, so `karpathy-guidelines` and
`code-simplifier` were **not** run — the rule fires only above 3.

### Re-check of the diagnosis (stage 1's problems and deferrals)

- The plan's own risks are all accounted for: R1 (a missing guard made the
  build fail opaquely) — the builder declares the signers, and the local
  evaluation passes; R2 (the escrow address changes) — it changed, and the
  deployed value still has to be recorded by D3b; R3 (the arbiter diverging
  between on-chain and off-chain) — **structurally impossible now**: the same
  `arbiterKeyHash` string feeds both the script parameter and the guard;
  R4 (the arbiter replacing the counterparty) — implemented as designed and
  stated as invariant 9 in `spec/dispute.md`; R5 (C1.2 has the same
  `extra_signatories` problem) — Gonzalo's C1.2 uses `guard.pubKey` correctly
  (checked); R6/R7/R8/R9 — unchanged and still deferred; R10 (the two address
  encoders) — resolved beyond the plan: one codec in `plutus-data.ts`.
- **No deferred pattern was built anyway**: the payment schedule's
  `StartDispute` is still rejected (`payment.ak`), there is no split
  resolution, no script arbiter, no per-lease arbiter, no damages oracle, and
  no frontend.

### Honest report

```
VERIFIED:     build  — just build → 0 errors, 0 warnings, 10 validators, ✓ Build complete
VERIFIED:     test   — just test → 107 Aiken checks, 9 test files / 32 tests, ✓ All tests passed
VERIFIED:     lint   — just -f on-chain/Justfile test → 107 checks, 0 errors, 0 warnings
VERIFIED:     flow   — the dispute exercised on a real devnet: deposit locked, dispute opened
                        (value and parties unchanged, state = InDispute), resolved with exactly
                        two required signers, the whole deposit paid to the landlord, the escrow
                        address left empty. Read back through the indexer API (curl above).
VERIFIED:     diff-hash — 8bcd81ea24f5d3293e0474dd8e32863cb8080552
NOT VERIFIED: preprod (D3a) — nothing is deployed on a public network, so no tx was
                        exercised against preprod. The devnet is the strongest signal available.
NOT VERIFIED: coverage — no coverage tooling exists in this repo (see SKIPPED).
NOT VERIFIED: the manual checklist below — Juan has not run it yet.
SKIPPED:      coverage — no coverage script, @vitest/coverage-v8 not installed.
LAZINESS-B:   cut 2 / uncut 0 — both applied (-10 lines); karpathy-guidelines and
              code-simplifier not run (cut <= 3).
DIFF-HASH:    8bcd81ea24f5d3293e0474dd8e32863cb8080552
```

### Manual checklist (for Juan)

```
MANUAL TEST — please run this yourself:
  1. cd /tmp/opencode/lane-b && export PATH="$HOME/.aiken/bin:$PATH"
  2. just -f devnet/Justfile dev      # wait until "Indexer serving the chain"
  3. cd off-chain && npm install --no-fund --no-audit --loglevel=error
  4. INDEXER_URL=http://localhost:8080/api/v1/ YACI_ADMIN_URL=http://localhost:10000 \
       npx vitest run src/dispute.integration.test.ts
     Expected: "Test Files 1 passed (1)" and "Tests 2 passed (2)" — the first test opens a
     dispute and resolves it 2-of-3, the second refuses a single signature.
  5. cd .. && just -f devnet/Justfile clean
```

`manual LGTM: pending` — Juan has not confirmed the checklist yet.
