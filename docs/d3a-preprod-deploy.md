# D3a — deploy validators to preprod: status

**Date:** 2026-12-11
**Status:** partially live. Two transactions are on preprod; two are still
missing. This document says precisely what is on chain, what is derived but
unexecuted, and what is left to finish.

> **This document was written when the sandbox it ran in had no outbound path
> to any Cardano host.** That is no longer true: the network reaches Demeter
> and the explorer, and real transactions have since been submitted. The
> sections below are the **current** state; the original account of the
> offline derivation is kept as context, because it explains where every
> number in the README comes from.

## What is on preprod right now

| Validator | Transaction | Hash |
|---|---|---|
| `deposit_escrow` (B1) | `createDeposit` — locks the security deposit at the escrow address with a valid `EscrowDatum` | `20aa84d66b2dcd8c1efffbfb82047d1058f0b7ecd5c6c34afa74b600b7e10f85` |
| `payment_schedule` (B2, mint) | `createSchedule` — mints the one-shot schedule token and locks the state UTxO | `aaf78bf914bed16f9921084e0db17753f82785d6702dc9e13f840520cbda48eb` |

Both are in the README's *"Deployed script addresses / policy IDs"* table with
their explorer links, and both were submitted through Demeter.

## What is still missing

The hackathon rule is **at least one real transaction per validator**
(B1, B2, B3). Two are still outstanding:

| Validator | Missing transaction | Why it is missing |
|---|---|---|
| `payment` (B2, spend) | `registerPayment` — registers one rent payment against the schedule above | Needs a funded tenant wallet and a provider key |
| `deposit_escrow` (B3) | `startDispute` → `resolveDispute` with two of the three signatures | Needs two of the demo wallets' mnemonics and a provider key |

**Both are blocked on the same two secrets**, which are not in this repository
and were not in the machine that ran this pass:

- `DEMETER_API_KEY` — the provider key for `cardano-preprod.blockfrost-m1.dmtr.host`
  (Demeter; Demeter wants the key in the `dmtr-api-key` header, not in the
  hostname). Without it nothing can be read or submitted.
- `MNEMONIC` — the mnemonic of the wallet that signs. For B2 that is the
  tenant; for B3 it is **two** of {landlord, tenant, arbiter}. The arbiter's
  mnemonic is *not* required: the quorum is two of the three parties, and
  landlord + tenant is a valid pair — the recipient just has to be one of the
  two that sign.

Put them in a local, gitignored `off-chain/.env.local`:

```
CARDANO_NETWORK=preprod
DEMETER_API_KEY=...
MNEMONIC="..."
```

Neither ever goes in the repo.

## Network, as measured on 2026-12-11

| Host | Reachable |
|---|---|
| `cardano-preprod.blockfrost-m1.dmtr.host` (Demeter) | yes — this is the provider `off-chain/src/node.ts` builds for `preprod` |
| `preprod.cardanoscan.io` | yes by TCP, but its **API is behind a Cloudflare challenge** — `curl .../api/v0/txs/<hash>` answers with an interstitial page, so verify through Demeter or Koios, not through that API |
| `api.koios.rest` | yes by TCP; the endpoints tried did not answer as expected |
| `faucet.preprod.cardano.org`, `faucet.cardano.org` | **no** — the faucet is unreachable from here |

The faucet being unreachable may not matter: the demo wallets were funded
earlier (the `createDeposit` transaction above proves the tenant's wallet was),
so a payment can be funded from what is already there.

## What was done offline (kept as context)

Everything below was completed without a network path and is still true.

1. **On-chain blueprint built and tested.** `just -f on-chain/Justfile build`
   regenerates `blueprint/plutus.json` with all validators (`deposit_escrow`,
   `giftcard`, `redeem`, `payment`, `payment_schedule`). `aiken check` passes
   **109** unit tests (post double-satisfaction fix), 0 errors, 0 warnings.
   - This required working around the same package-resolution friction
     AGENTS.md already calls out for this project: Aiken's package manager
     fetches dependency zipballs from `api.github.com`, which that sandbox's
     network policy did not allow. The dependency itself (`aiken-lang/stdlib`
     `v4.0.0`) is pinned in `on-chain/aiken.toml` / `aiken.lock` and is public
     — it was fetched via plain `git clone` (which *is* reachable) and placed
     where Aiken's downloader would have put it (`~/.cache/aiken/packages/…` +
     `on-chain/build/packages/…`, both gitignored, build-only). No source was
     changed or substituted.
2. **Three throwaway preprod wallets generated, offline.** Landlord, tenant and
   arbiter, via `off-chain/scripts/gen-wallet.mjs` (committed, so anyone can
   generate more on demand). Mnemonics are **not** committed and are not in
   this report — only the public payment key hashes and testnet addresses, which
   are in the README.
   - The landlord and arbiter wallets have not been funded; the tenant's has,
     since it signed the `createDeposit` transaction.
3. **The arbiter key decision — made.** A dedicated throwaway key, distinct from
   the landlord and tenant demo wallets, was generated for the arbiter role.
   It is the `deposit_escrow` validator parameter, so it fixes the escrow's
   script hash and address. It is recorded in the README; changing it would mean
   a different `deposit_escrow` script address and a recomputation of
   everything derived from it.
4. **The `deposit_escrow` script address — derived offline, verified.** Applying
   the arbiter's key hash to the compiled validator (`applyParamsToScript`,
   exactly what the off-chain `DepositEscrowContract` does internally) is a
   pure function of the blueprint and the parameter — no network needed to
   compute it. The result is in the README and can be recomputed by anyone:
   ```bash
   # see the README's "Preprod deployment" section
   node off-chain/scripts/gen-wallet.mjs landlord   # only if you need fresh keys
   ```
5. **B2's `payment_schedule` policy ID — obtained from a real transaction.**
   `PaymentContract.getScripts()` derives the schedule's policy ID and script
   address from a **seed UTxO**, chosen by the create-schedule transaction at
   the moment it is built (`off-chain/src/payment.ts`, the one-shot/thread-token
   pattern — see `spec/payment.md`). There is no meaningful "the B2 address"
   without a real schedule-creation transaction; that is why it is only in the
   README now, and why the `createSchedule` transaction above is what makes it
   evidence rather than a derivation.

## What a human needs to do to finish D3a/D3b

1. **Get a preprod provider key** (Demeter, Blockfrost or Koios — the rules
   accept any of the three) and put it in `DEMETER_API_KEY` in a local
   `off-chain/.env.local`, with the `MNEMONIC` of the signing wallet. Never
   commit either.
2. **Run the two missing transactions**:
   - B2 spend: `PaymentContract.createSchedule(...)` if the schedule above
     cannot be reused (its owner's mnemonic has to be the one you have), then
     `registerPayment(...)`. The payment's validity window has to fall inside
     the open period (`next_due - period ≤ paid_at`), and the validator wants
     that window to be finite and at most 10 minutes wide — a short period
     makes it easy to frame. Patterns: `off-chain/src/payment.integration.test.ts`.
   - B3: `startDispute(...)` then `resolveDispute(...)` with two of the three
     parties. The builders return the transaction **unsigned**: the caller
     assembles it with the witnesses of the two wallets. Patterns:
     `off-chain/src/dispute.integration.test.ts`.
3. **Verify each resulting transaction** and fill the README's "Preprod tx"
   column: one row per validator, with the explorer link.
4. **Re-derive the escrow address offline** (`applyParamsToScript` with the
   arbiter key hash) and compare it with the README's before trusting it. It
   costs nothing and catches a mismatched blueprint early.

## Note on the double-satisfaction fix

`fix/escrow-own-ref-tagging` (the parallel lane fixing a double-satisfaction
bug in `deposit_escrow.ak`) merged into `staging` while this branch was being
built — it landed *after* the address was first derived here, so that first
address was stale and has been **recomputed** against the fixed validator (the
values now in the README reflect the fix; `aiken check` moved from 107 to
**109** passing tests with the fix's own two new tests). The original note is
kept for context on why this mattered enough to double-check:

> Per the task brief, branch `fix/escrow-own-ref-tagging` had not merged into
> `staging` as of this branch's start. **Deployed against current `staging`
> (post-fix, now that it's merged).** This is exactly the situation the brief
> anticipated: *"If it hasn't merged yet when you need to deploy, deploy
> against current staging and say so clearly"* — it hadn't, then it did, so the
> address was recomputed before anything was claimed final. If anything else
> changes the validator's bytecode before a human runs the real preprod
> transactions, the derived script address in the README would need recomputing
> again, since changing the validator changes its hash.
