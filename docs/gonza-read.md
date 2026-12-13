# Gonza — read this before your next branch

**As of:** 2026-12-11 · `staging` after PR #19
**Deadline:** 2026-12-13, 18:00 UTC. The judged commit is the one on `master`.

This is the short version of what changed, what you should not re-open, and
what is still blocked. The deeper documents are linked at the bottom.

---

## 1. Where the project stands

| Phase | Tickets | State |
|---|---|---|
| 1 — on-chain validators | B1.1–B1.3, B2.1–B2.3 | done, on `staging` |
| 2 — off-chain builders | C1.1–C1.3, C2.1–C2.3 | done, on `staging` |
| 3 — dispute + integration | B3, C3 | done, on `staging` |
| 4 — frontend + preprod | D1.1, D1.2, D2.1, D2.2, D3a, D3b | **screens done; preprod partially done** |

> **Update (2026-12-13):** `master` is promoted and is the judged commit. This
> document is kept as the record of the handoff; for the current state read
> [`status.md`](status.md).

`master` was still the initial scaffold when this was written. It is not any
more: it tracks `staging` content-for-content.

---

## 2. What is on `staging` now that changes how you work

### The escrow validator is parameterised

```aiken
validator deposit_escrow(arbiter: VerificationKeyHash) { ... }
```

The arbiter is a **deployment constant**, not a datum field: whoever creates
the escrow must not be able to pick the third party of their own dispute. The
consequence is that the escrow's **script hash and address depend on the
arbiter key**.

- Arbiter key hash (decided, do not change):
  `1c9905666f79076e74a789770c25f4ab3624b3baee851db66b3b97b6`
- `deposit_escrow` script hash:
  `06894386ef3d416a3de05be138241224b6d9207268567965e1f712b8`
- `deposit_escrow` address:
  `addr_test1wqrgjsuxau75z63aupd7zwpyzgjtdkfqwf59v7t9u8m39wqu2hxqw`

**If you change the arbiter you change the address**, which invalidates the
registered preprod transaction and every document that quotes it. It is a
testnet and it is decided. Do not change it.

### The escrow's redeemer vocabulary is v2

`ResolveDispute { to_landlord: Bool }` was appended **last**, so the
constructor indices did not move: `Deposit` 0, `ReleaseToLandlord` 1,
`RefundToTenant` 2, `StartDispute` 3, `ResolveDispute` 4.
`StartDispute` is no longer a rejected placeholder.

### Payouts are tagged

`paid_to` counts an output toward the payout only when it is addressed to the
party **and** carries `InlineDatum(own_ref)` — the escrow's own
`OutputReference`. That closed the double-satisfaction gap. **Any payout output
you build must carry that tag**, exactly like the payment protocol tags rent
with the schedule's reference.

### Off-chain contract signature

```ts
new DepositEscrowContract({ provider, network, wallet, arbiterKeyHash });
```

The contract derives its address from the **parameterised** script. A contract
that does not apply the parameter derives a different address than the chain
runs, and the deposit locks where nobody can spend it from.

### Copy that was wrong and is now right

The old landlord copy said *"every action here needs two signatures"*. That is
false: **opening a dispute takes one signature**, and so does a refund after
the deadline. The screens now say which case is which. If you write product
copy, keep that distinction — it is in `spec/dispute.md`.

---

## 3. What is blocked, and on what

**Two preprod transactions are missing.** The hackathon rule is at least one
real transaction per validator.

| Validator | Have | Missing |
|---|---|---|
| `deposit_escrow` (B1) | `createDeposit` `20aa84d6…` | — |
| `payment_schedule` (B2, mint) | `createSchedule` `aaf78bf9…` | — |
| `payment` (B2, spend) | — | `registerPayment` |
| `deposit_escrow` (B3) | — | `startDispute` + `resolveDispute` |

Both are blocked on **one thing**: the mnemonic of the wallet that holds the
funds, `addr_test1qqqj4087022fccqtuqk7enp024fggvndw6awk8u7xlsvxqgzxflp242qyzkzz7grxqnpt5xsxr5aphxlxnfdegalnwmqdlxxg9`
(payment key hash `012abcfe7a949c600be02deccc2f555284326d76baeb1f9e37e0c301`,
9,947 ADA).

**The `DEMETER_API_KEY` is not the blocker.** `preprod.koios.rest/api/v1/submittx`
accepts `application/cbor` with no key at all. A provider key only makes reads
friendlier.

The second signature for the dispute can be the landlord
(`99b4baed…`, never funded) **or the arbiter** (`1c990566…`) — the arbiter only
signs, it never spends, so it needs no funds.

With both mnemonics:

```bash
cd off-chain
MNEMONIC_TENANT=… MNEMONIC_ARBITER=… npx tsx scripts/prepare-preprod-txs.ts --submit
```

`resolveDispute` cannot be prepared in advance: its payout is tagged with the
`OutputReference` of the disputed UTxO, which is the dispute transaction's own
hash. It has to be built after `startDispute` lands.

---

## 3b. What the demo cannot do — say it before a judge finds it

Three gaps that are real, known, and better stated than discovered:

| Gap | What it means | Why it is acceptable today |
|---|---|---|
| **No lease creation in the UI** | The console reads and acts on the deployed escrow and schedule; there is no form that calls `createDeposit` or `createSchedule`. | Both builders exist, are tested, and are what created the on-chain transactions. The demo deployment is single-lease by design, not because the contract cannot do more. |
| **One escrow per deployment address** | `deposit_escrow` has no per-lease identity token, so `readEscrowState()` returns the first datum-carrying UTxO at the script address. | Only one lease exists under this arbiter, so the ambiguity cannot bite. The fix is the one-shot token the payment schedule already uses — see `spec/escrow.md`, *Known limitation*. |
| **No submit step for a two-signature transaction** | The console builds, signs partially and exports the transaction; once both signatures exist, nothing in the repo takes the signed bytes and submits them. | Preprod is out of reach for the demo anyway (the two missing transactions are blocked on a key), so the demo never reaches that step. Say "the signed blob goes to any Cardano submit endpoint" rather than claiming a button exists. |

If asked "can a landlord onboard a second tenant?", the honest answer is:
the contract supports it (`createDeposit` + `createSchedule` take any parties),
the console only shows the deployed one, and the escrow reader would need the
per-lease token before it could tell two deposits apart safely.

## 4. What is decided — do not re-open

| Decision | Why |
|---|---|
| **Build & export** is the write flow for escrow actions | They need two signatures and the quorum counts *required signers*. A one-click button would lie. The UI builds, signs partially, shows the transaction, names who still has to sign, and exports it. |
| **Dark-only** | The product is a console; there is no light mode and no plan for one. |
| **Iosevka for chain data** | Amounts, hashes, timestamps and the exported transaction. Labels stay Fira Sans, titles Space Grotesk. 48 KB of subset woff2, self-hosted. |
| **Slashed zero stays** | It is the font's default, it matches the hashes and timestamps in the same column, and it stops `0` reading as `O` in a figure. |
| **`active` reads as "Locked"** | It is the plain-language label for the state; `released`/`refunded` say who they went to. |
| **A split resolution is out of scope** | By decision, not oversight: a split pays both parties, so both must sign, and the arbiter could no longer force an outcome. |

---

## 5. How to run the thing

```bash
export PATH="$HOME/.aiken/bin:$PATH"   # aiken is not on PATH by default
just build                             # on-chain, off-chain, frontend
just test                              # Aiken + off-chain + frontend + ephemeral devnet
just clean
```

`just test` covers the frontend now. If your machine cannot install the
frontend's dependencies, run the components separately — the README lists the
commands.

For the app:

```bash
cp frontend/.env.example frontend/.env.local   # fill VITE_DEMETER_API_KEY
just -f frontend/Justfile dev
```

**One caveat about the devnet gate:** `just test` timed out twice in seven runs
on the machine this was built on, each time in a different integration test,
with 180 s elapsed. It is resource pressure (devnet JVM + cardano-node + Vite +
a browser on 19 GB), not a code failure. If it happens to you, re-run before
assuming your change broke something.

---

## 6. Before you push anything

- One branch per ticket, forked from `staging`, rebased before the PR.
- `just build && just test` green on a clean checkout. No invented evidence:
  if you did not run it, say so.
- `spec/` moves in the same commit as the validator or the transaction it
  describes.
- The arbiter, the escrow address and the registered preprod tx hashes are
  **evidence** — do not touch them.
- Never commit `DEMETER_API_KEY`, `MNEMONIC`, `blueprint/plutus.json` or
  `on-chain/plutus.json`.

---

## 7. Where the detail lives

| Document | What it answers |
|---|---|
| `docs/handoff-b3-dispute.md` | The dispute flow, its invariants and its three trade-offs |
| `docs/handoff-d3b-preprod.md` | What is on preprod, what is not, and the exact block |
| `docs/d3a-preprod-deploy.md` | The deployment story and how to finish it |
| `spec/escrow.md`, `spec/payment.md`, `spec/dispute.md` | The protocol, as it is reviewed against the code |
| `AGENTS.md` → *Current state* | The same decisions, in the form an agent inherits |
| `frontend/DESIGN.md` | The visual system, its tokens and its contrasts |
| `off-chain/scripts/verify-preprod-evidence.ts` | Recomputes every published address from the code and reads the transactions back |

Run that last one before trusting any number in the README:

```bash
cd off-chain && npx tsx scripts/verify-preprod-evidence.ts
```

It is the only check that compares the README against both the code and the
chain at once.

---

## 8. If you have one hour

1. Run `just build && just test` and confirm it is green on your machine.
2. Run the evidence script above and confirm `all checks passed`.
3. Get the tenant mnemonic from Juan and send the two missing transactions.
4. Then `master` can be promoted with the hard rule satisfied.
