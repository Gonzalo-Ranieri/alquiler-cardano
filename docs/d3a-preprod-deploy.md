# D3a — deploy validators to preprod: status

**Date:** 2026-12-11
**Outcome:** two transactions are on preprod (B1 `createDeposit`, B2
`createSchedule` mint). The B2 **spend** and the B3 **dispute** are still
missing: they are built and locally evaluated, and they are waiting for the
signing key of the wallet that owns the preprod funds. The provider side is
**not** a blocker — Koios reaches preprod without an API key. See
[`docs/handoff-d3b-preprod.md`](handoff-d3b-preprod.md) for the current,
verified account; the sections below are kept as the original account of how
this got here.

## What this covers (and doesn't)

Ticket D3a's Definition of Done is: *script addresses and policy IDs obtained
and verified on a preprod explorer*, with *at least one transaction per
validator executed successfully on preprod*.

**Two of the three validators have a transaction on preprod** — `deposit_escrow`
(B1) and `payment_schedule` (B2, mint) — and both were read back from the
chain and from the live explorer. **Two are missing**: `payment` (B2, spend)
and the dispute path of `deposit_escrow` (B3). Both are blocked on one
secret: the mnemonic of the tenant wallet, which is not in this repository
and is not recoverable from it. The acceptance criteria are therefore not met
yet.

## What was done

Kept as the original, offline account of this ticket — it explains where every
number in the README came from. Two of the derived values have since been
confirmed on chain, and the demo wallets named in it are **not** the wallets
the deployed transactions use (see the handoff).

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

**Superseded — see [`handoff-d3b-preprod.md`](handoff-d3b-preprod.md) for the
measured state.** The network wall described below is gone: `preprod.koios.rest`
(reads **and** submissions, no API key), `preprod.cardanoscan.io` (readable
from a real browser — its API is behind a Cloudflare challenge) and
`cardano-preprod.blockfrost-m1.dmtr.host` (reachable, but `HTTP 401` without
a key) are all reachable now. What is left is the **signing key**, and a
faucet that needs either an IOG-issued API key or a human to clear a captcha.

The original account, kept because it explains where every number in the
README came from:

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

Updated for the current state — the full version is in
[`handoff-d3b-preprod.md`](handoff-d3b-preprod.md).

1. **Get the mnemonic of the tenant wallet.** Not a provider key: Koios
   reaches preprod without one. The tenant wallet owns the preprod funds and
   is the tenant of both the escrow and the schedule, so its signature is
   required by the B2 spend and by the dispute. The landlord's (or the
   arbiter's) mnemonic is the second signature the B3 quorum needs.
2. **Fund the demo wallets** (or your own set, regenerated with
   `off-chain/scripts/gen-wallet.mjs`) — the current IOG faucet asks for an
   API key and a captcha; see the handoff for what was tried.
3. **Run the two remaining transactions.** They are already built against the
   live chain by `off-chain/scripts/prepare-preprod-txs.ts`; with the
   mnemonics in the environment, `--submit` signs and sends them:
   - B2: `PaymentContract.registerPayment(...)` — `off-chain/src/payment.ts`.
   - B3: `startDispute(...)` then `resolveDispute(...)` with two of the three
     parties' signatures — `off-chain/src/escrow.ts`,
     `off-chain/src/dispute.integration.test.ts` for the pattern. The
     resolution can only be built after the dispute is on chain: its payout
     is tagged with the disputed UTxO's own `OutputReference`.
4. **Verify each resulting transaction** on
   <https://preprod.cardanoscan.io/transaction/<hash>> and add the hashes to
   the README's "Preprod tx" column.
5. Re-run the evidence check, which recomputes every published address and
   reads the chain: `cd off-chain && npx tsx scripts/verify-preprod-evidence.ts`.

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
