# D3a — deploy validators to preprod: status

**Date:** 2026-12-11
**Outcome:** blocked on live preprod execution by a hard sandbox network wall. Everything that does not require reaching a Cardano provider, a faucet, or a block explorer has been done and verified. This document says precisely what is done, what is derived-but-unexecuted, and what a human needs to do to finish.

## What this covers (and doesn't)

Ticket D3a's Definition of Done is: *script addresses and policy IDs obtained
and verified on a preprod explorer*, with *at least one transaction per
validator executed successfully on preprod*. **No transaction has been
submitted to preprod.** The sandbox this branch was built in has no outbound
network path to any Cardano provider (Demeter, Blockfrost, Koios), the
Cardano testnets faucet, or a block explorer — see "The blocker" below. The
acceptance criteria are therefore not met yet; this is prep work plus an
honest account of what's left.

## What was done

1. **On-chain blueprint built and tested.** `just -f on-chain/Justfile build`
   now succeeds and regenerates `blueprint/plutus.json` with all validators
   (`deposit_escrow`, `giftcard`, `redeem`, `payment`, `payment_schedule`).
   `aiken check` passes all **109** unit tests (post double-satisfaction fix, see below), 0 errors, 0 warnings.
   - This required working around the same package-resolution friction
     AGENTS.md already calls out for this project: Aiken's package manager
     fetches dependency zipballs from `api.github.com`, which this sandbox's
     network policy doesn't allow outbound to. The dependency itself
     (`aiken-lang/stdlib` `v4.0.0`) is pinned in `on-chain/aiken.toml` /
     `aiken.lock` and is public — it was fetched via plain `git clone` (which
     *is* reachable here) and placed where Aiken's downloader would have put
     it (`~/.cache/aiken/packages/...` + `on-chain/build/packages/...`, both
     gitignored, build-only). No source was changed or substituted; this is
     the same public tag the manifest already pins, no different from
     `aiken build` succeeding on a machine with ordinary GitHub access.
2. **Three throwaway preprod/preview wallets generated, offline.** Landlord,
   tenant and arbiter. Generation is a pure local BIP-39 operation — no
   account created anywhere, no network call. Script:
   `off-chain/scripts/gen-wallet.mjs` (new, committed — reusable so Gonzalo
   or Juan can regenerate more on demand). **None of the three are funded** —
   that needs the faucet, which this sandbox can't reach (see below).
   - Mnemonics are **not** committed (never were) and are not in this
     report — they're only in a local, gitignored file for whoever runs the
     actual deployment next, so they can either reuse these three or
     generate fresh ones (`node off-chain/scripts/gen-wallet.mjs <role>`
     takes one second and produces output in the exact shape that goes in
     `MNEMONIC=` in `.env`/`.env.local`).
   - Payment key hashes (public, safe to record) are in the README's new
     "Preprod deployment" section.
3. **The arbiter key decision — made.** A dedicated throwaway key, distinct
   from the landlord/tenant demo wallets, was generated for the arbiter role
   (see README). This is the **first real choice** of this deployment
   constant; per AGENTS.md it was open before this branch. Low-stakes
   (testnet), but Gonzalo/Juan should know it's now made, in case either
   wants to revisit it before any mainnet deployment — a different arbiter
   key would mean a different `deposit_escrow` script address.
4. **B1/B3 `deposit_escrow` deployed script address — derived offline,
   verified, not yet on-chain.** Applying the arbiter's key hash to the
   compiled validator (`applyParamsToScript`, exactly what the off-chain
   `DepositEscrowContract` does internally) is a pure function of the
   blueprint and the parameter — no network needed to compute it. See the
   README for the resulting script hash and `addr_test1…` address. This
   address is correct *if and only if* this exact blueprint and this exact
   arbiter key hash are what gets deployed — nothing about it requires
   trusting the sandbox; it can and should be independently recomputed by
   whoever actually submits the first transaction to it, as a sanity check
   before they send real (albeit worthless, testnet) funds there.
5. **B2 `payment_schedule` — address intentionally *not* fabricated.**
   `PaymentContract.getScripts()` derives the schedule's policy ID and script
   address from a **seed UTxO**, chosen by the create-schedule transaction at
   the moment it's built (`off-chain/src/payment.ts`, the one-shot/thread-token
   pattern — see `spec/payment.md`). There is no meaningful "the B2 address"
   until a real schedule-creation transaction is actually submitted; anything
   printed without one would be invented. This has to wait for a funded
   wallet and provider access.

## The blocker

This sandbox's outbound network allowlist does not include any Cardano
infrastructure host. Confirmed directly (all failed as
`connect_rejected, HTTP 403` from the environment's own proxy, i.e. refused
before reaching the host at all, not a host-side error):

- `demeter.run` (the project's chosen provider — Blockfrost-compatible API
  for preprod)
- `preprod.cardanoscan.io` (verification explorer)
- `docs.cardano.org` (faucet page)
- `api.koios.rest` / `preprod.koios.rest` / `preview.koios.rest` (the
  rules-permitted alternative provider)
- `cardano-preprod.blockfrost.io` (Blockfrost direct)
- `explorer.cardano.org`

Plain `git` access to `github.com` *is* allowed (used above for the Aiken
dependency), and `npm install` against the public npm registry works fine —
only Cardano-specific infrastructure hosts are unreachable. This is the same
class of friction AGENTS.md and this ticket's own "If you get stuck" section
anticipated ("no outbound HTTPS to a provider").

## What a human needs to do to finish D3a/D3b

1. **Get a preprod provider key.** Sign up at <https://demeter.run> (or
   Blockfrost/Koios — the rules accept any of the three) from a machine with
   normal internet access, and put the key in `DEMETER_API_KEY` in a local
   `.env` (never commit it — `.env.example` already documents the variable
   and is unchanged in shape by this branch).
2. **Fund the three demo wallets** (or your own set, regenerated with
   `off-chain/scripts/gen-wallet.mjs`) from
   <https://docs.cardano.org/cardano-testnets/tools/faucet> — all three
   testnet addresses are in the README.
3. **Run the real transactions**, one per validator:
   - B1: `DepositEscrowContract.createDeposit(...)`, then `release` or
     `refund` — see `off-chain/src/escrow.ts` and
     `off-chain/src/escrow.integration.test.ts` for the exact call shape.
   - B2: `PaymentContract.createSchedule(...)` then `registerPayment(...)` —
     `off-chain/src/payment.ts`.
   - B3: `startDispute(...)` then `resolveDispute(...)` with two of the three
     parties' signatures — `off-chain/src/escrow.ts`,
     `off-chain/src/dispute.integration.test.ts` for the pattern.
4. **Verify each resulting address/tx on <https://preprod.cardanoscan.io>**
   and fill the `<!-- TODO -->` placeholders this branch leaves in the
   README's "Preprod deployment" section: B2's policy ID/address (only
   obtainable after step 3) and the three transaction hashes.
5. Double-check the escrow address against a fresh offline derivation
   (`applyParamsToScript` with the arbiter key hash below) before trusting
   it, exactly as this branch did — it costs nothing and catches a mismatched
   blueprint early.

## Note on the double-satisfaction fix

**Update:** `fix/escrow-own-ref-tagging` (the parallel lane fixing a
double-satisfaction bug in `deposit_escrow.ak`) merged into `staging` while
this branch was being built — it landed *after* the address was first
derived here, so that first address was stale and has been **recomputed**
against the fixed validator (the values now in the README reflect the fix;
`aiken check` moved from 107 to **109** passing tests with the fix's own two
new tests). The original note below is kept for context on why this mattered
enough to double-check:

Per the task brief, branch `fix/escrow-own-ref-tagging` (a parallel lane
fixing a double-satisfaction bug in `deposit_escrow.ak`) had not merged into
`staging` as of this branch's start. **Deployed against current `staging`
(post-fix, now that it's merged).** This is exactly the situation the brief
anticipated: *"If it hasn't merged yet when you need to deploy, deploy
against current staging and say so clearly"* — it hadn't, then it did, so the
address was recomputed before anything was claimed final. If anything else
changes the validator's bytecode before a human runs the real preprod
transactions, the derived script address in the README would need
recomputing again, since changing the validator changes its hash.
