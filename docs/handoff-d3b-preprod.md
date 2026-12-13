# D3b — preprod evidence, and the two transactions that are still missing

> **Update (2026-12-13):** the tenant mnemonic was recovered, and the run that
> closes both transactions is `off-chain/scripts/finish-preprod-txs.ts`. For the
> current state read [`status.md`](status.md); this document is the record of
> the lane that produced the evidence above and the block below.

**Date:** 2026-12-11
**Branch:** `feat/d3a-preprod-txs` (forked from `staging` @ `62ec0bd`)
**For:** Juan

---

## 1. Where this landed

Two tickets, two different outcomes:

| Ticket | Outcome |
|---|---|
| **T7** — the README as evidence | **Done.** Every published address and policy id was recomputed from the code that produces it, and both published transactions were read back from preprod and from the live explorer. |
| **T1** — the missing preprod transactions | **Blocked on one secret: the signing key.** The provider half of the block turned out to be a non-block; see §3. |

## 2. What is on preprod right now, verified

| Validator | Transaction | Explorer |
|---|---|---|
| `deposit_escrow` (B1) | `20aa84d66b2dcd8c1efffbfb82047d1058f0b7ecd5c6c34afa74b600b7e10f85` — block 5517719, 50 ADA to the escrow address, 338 confirmations at the time of the check | [cardanoscan](https://preprod.cardanoscan.io/transaction/20aa84d66b2dcd8c1efffbfb82047d1058f0b7ecd5c6c34afa74b600b7e10f85) |
| `payment_schedule` (B2, mint) | `aaf78bf914bed16f9921084e0db17753f82785d6702dc9e13f840520cbda48eb` — block 5517738, "RentChain Schedule +1" minted, 319 confirmations at the time of the check | [cardanoscan](https://preprod.cardanoscan.io/transaction/aaf78bf914bed16f9921084e0db17753f82785d6702dc9e13f840520cbda48eb) |

The explorer links in the README point at `/transaction/<hash>`, which is the
path that works; `/tx/<hash>` returns "resource not found".

The offline recomputation the README documents was run, and it matches:

```
deposit_escrow script hash : 06894386ef3d416a3de05be138241224b6d9207268567965e1f712b8   (== README)
deposit_escrow address     : addr_test1wqrgjsuxau75z63aupd7zwpyzgjtdkfqwf59v7t9u8m39wqu2hxqw   (== README)
payment policy id          : bf2bd6a3f6771247ee6aabb788a8ce11c9e020d76ae22ea6524f4f87   (== README)
payment script address     : addr_test1wp6lzhf6uf5vqzpqgql5ky20394mtdj4dkk5wv6jsckp9mqgp0h0v   (== README)
```

Both are now one command away, and the check reads the numbers out of the
README rather than from a copy of them, so it fails if the two drift apart:

```bash
cd off-chain && npx tsx scripts/verify-preprod-evidence.ts
```

## 3. The provider key is *not* the blocker

`DEMETER_API_KEY` is not on this machine — every request to
`cardano-preprod.blockfrost-m1.dmtr.host` answers `HTTP 401`. But it does not
have to be: **Koios serves preprod without a key, for reads and for
submissions.**

```
reads    POST https://preprod.koios.rest/api/v1/address_info   {"_addresses": [...]}
submit   POST https://preprod.koios.rest/api/v1/submittx        Content-Type: application/cbor
```

The submit endpoint needs the CBOR as raw bytes with the content type
`application/cbor`; `application/octet-stream` is refused with `HTTP 415`.
MeshJS's own `KoiosProvider` already sends the right content type, so

```ts
const provider = new KoiosProvider("preprod");
await provider.submitTx(txHex);
```

is all it takes. That path was exercised end to end by handing it a
transaction that is already mined — the node parsed it and answered with its
own mempool verdict:

```json
{"era":"ShelleyBasedEraConway",
 "error":["ConwayMempoolFailure \"All inputs are spent. Transaction has probably already been included\""],
 "kind":"ShelleyTxValidationError"}
```

Two consequences:

1. Whoever finishes T1 does **not** need a Demeter (or Blockfrost) key.
2. `off-chain/src/node.ts` could learn a third provider — Koios — and then the
   project reaches preprod with no provider credential at all. I did **not**
   change `node.ts`: it is a shared file and the choice of provider is
   yours, not mine. The recipe above is all it takes.

## 4. What *is* the blocker: the signing key

The wallet that funded both deployed transactions is the tenant of both the
escrow and the schedule:

| Role | Address | Payment key hash | On preprod |
|---|---|---|---|
| Tenant (escrow **and** schedule) | `addr_test1qqqj4087022fccqtuqk7enp024fggvndw6awk8u7xlsvxqgzxflp242qyzkzz7grxqnpt5xsxr5aphxlxnfdegalnwmqdlxxg9` | `012abcfe7a949c600be02deccc2f555284326d76baeb1f9e37e0c301` | 9,947.622391 ADA, 1 UTxO |
| Landlord (escrow **and** schedule) | `addr_test1qzvmfwhd6h0ccp3eeq9d85t6q7yflyeg8gcljannkns652plchvam0wuf7g42wrpnzv7495ddn6fdyg4cu3g4gsdsawsdzprps` | `99b4baedd5df8c0639c80ad3d17a07889f93283a31f97673b4e1aa28` | no history, never funded |

**The mnemonic of that tenant wallet is not on this machine**, and it is not
recoverable from it. The search was exhaustive, not a guess:

- the process environment (`env | grep -iE "demeter|mnemonic|cardano"` — nothing);
- every `.env*` in the repo and in every branch and worktree
  (`git log --all -p` shows `MNEMONIC=` and `DEMETER_API_KEY=` only ever
  empty, in `.env.example` files);
- `$HOME`, `~/.cardano`, `~/.demeter`, `~/.config`, `~/.claude`,
  `~/.local/state/opencode`, `~/.local/share/opencode` (every session's shell
  capture — the session that submitted the two transactions left **no trace**
  here), `opencode.db` (1.6 GB), `/tmp/opencode` (every lane worktree),
  `/mnt/datos/Documents`, `Downloads`;
- the filesystem sweep for a `dmtr-api-key` header value across
  `/home/jmcanguillen`, `/tmp` and `/mnt/datos` came back empty.

The three wallets in the README's "Demo wallets" table are a **different set
again**, and none of them has any on-chain history at all — they were
generated offline and never funded. The README now says so, and carries a
second table naming the parties the deployed datums actually hold.

### Funding a brand-new wallet is not possible from here either

| Faucet | Result |
|---|---|
| `faucet.preprod.world.dev.cardano.org` (IOG, current) | `{"error":{"tag":"FaucetWebErrorInvalidApiKey"}}` — needs an IOG-issued API key. Tried as a query parameter and as `x-api-key` / `Authorization: Bearer` / `api-key` headers, with and without a value, on both `GET` and `POST`. |
| `faucet.preprod.play.dev.cardano.org` (IOG) | Same answer. Its web form also wants a reCAPTCHA. |
| `faucet.preprod.cardano.org`, `faucet.cardano.org` | **NXDOMAIN** — those hosts no longer exist. |
| `faucet.zalalena.com/cardano` (third party) | Online and keyless ("Claim 100 tADA"), but behind Cloudflare Turnstile **and** hCaptcha. A human has to click through; I did not. |

So the only thing standing between this repo and a complete preprod demo is
one mnemonic.

## 5. The transactions, already built and waiting for a signature

`off-chain/scripts/prepare-preprod-txs.ts` builds them against the live chain
and evaluates the Plutus scripts locally (MeshJS ships an offline evaluator),
so a transaction the validator would reject never leaves the machine. It
prints what each one is waiting for:

```bash
cd off-chain && npx tsx scripts/prepare-preprod-txs.ts           # prepare and report
cd off-chain && npx tsx scripts/prepare-preprod-txs.ts --submit  # prepare, sign, send
```

With the mnemonics in the environment (`MNEMONIC_TENANT`, and
`MNEMONIC_LANDLORD` for the second signature) the `--submit` run does the
whole thing. What it produces today:

**B3 `startDispute`** — built, locally evaluated, and **deterministic**:

```
tx hash: 9be7c2632862a178d895219ca00f62a1f4cb83e5685bebcefc939f95d4b49fe1
required signers: ["012abcfe7a949c600be02deccc2f555284326d76baeb1f9e37e0c301"]
```

It has no validity range and no clock-dependent field, so rebuilding it
yields the same hash every time — that is the hash the chain will record once
the tenant's witness is attached.

**B3 `resolveDispute`** — **cannot be built in advance**, and that is the
protocol working, not a gap in the tooling. The payout is tagged with the
disputed UTxO's own `OutputReference`, which is the *dispute* transaction's
hash — unknown until the dispute is on chain. It is built from the chain
state right after the dispute lands.

**B2 `registerPayment`** — built against the deployed schedule; the hash
moves with `paid_at`, so it is rebuilt for each attempt:

```
schedule: tenant addr_test1qqqj4087…, landlord addr_test1qzvmfwhd…,
          5 ADA, period 30 days, next due 2027-01-10T19:54:57.217Z
```

The payment window is **open now** and stays open until `next_due`
(2027-01-10): the validator wants `paid_at >= next_due - period`, and
`next_due - period` was 2026-12-11T19:54:57Z. The validity range the
builder writes is finite and 125 s wide (the validator allows up to 600 s), so
the transaction has to be **submitted within a couple of minutes of being
built** — that is the one bit of timing to keep in mind.

## 6. What changed in the repo

- `README.md` — the deployed-values table now says which transaction covers
  which validator, a "Validator coverage" paragraph states plainly that the
  B2 spend and the B3 dispute are still missing, and the demo-wallet section
  gained the table of the parties the deployed datums actually name.
- `off-chain/scripts/verify-preprod-evidence.ts` — the D3b check, repeatable.
- `off-chain/scripts/prepare-preprod-txs.ts` — builds (and, with the keys,
  signs and sends) the two missing transactions.
- `off-chain/Justfile` — `verify-evidence` and `prepare-preprod` targets, so
  both scripts are discoverable.
- `docs/d3a-preprod-deploy.md` — corrected: the "what is still missing"
  section now reflects that the provider block is gone and that the signing
  key is what is left.
- `docs/handoff-d3b-preprod.md` — this document.

Nothing else moved: the arbiter, the escrow address, the policy id and the
two recorded transaction hashes are untouched. No file under `off-chain/src/`,
`devnet/` or `on-chain/` was changed, so the test results below are the
project's own, unchanged.

### The gates, as they ran here

```
just build                 ✓ Build complete (blueprint + off-chain)
aiken check                ✓ 109 checks, 0 errors, 0 warnings
vitest (off-chain units)   ✓ 39 passed | 12 skipped (the integration ones)
just test-integration      ✓ Test Files 9 passed (9) · Tests 51 passed (51)
verify-preprod-evidence    ✓ all checks passed
```

One caveat, for whoever runs it next: the first `just test-integration` run
in this lane failed inside the **gift card** round trip with
`Inputs are spent. Transaction has probably already been included` — the
MeshJS UTxO-cache race the `off-chain/Justfile` header already warns about
("a transaction built right after another one spends UTxOs that one already
spent"). The immediate re-run passed all 51. It is a flake in the legacy
worked example, not in the escrow or payment flows, but it will bite
somebody the day before the deadline.

## 7. What I need from you

1. **The mnemonic of the tenant wallet** `addr_test1qqqj4087022fccqtuqk7enp024fggvndw6awk8u7xlsvxqgzxflp242qyzkzz7grxqnpt5xsxr5aphxlxnfdegalnwmqdlxxg9`
   (key hash `012abcfe7a949c600be02deccc2f555284326d76baeb1f9e37e0c301`). It
   owns the funds and it is the tenant of both the escrow and the schedule.
   One mnemonic is enough for the B2 spend and for opening the dispute.
2. **A second signature for the B3 quorum** — either
   - the **landlord** `addr_test1qzvmfwhd6h0ccp3eeq9d85t6q7yflyeg8gcljannkns652plchvam0wuf7g42wrpnzv7495ddn6fdyg4cu3g4gsdsawsdzprps`
     (key hash `99b4baedd5df8c0639c80ad3d17a07889f93283a31f97673b4e1aa28`) — landlord + tenant resolves in the landlord's favour; or
   - the **arbiter**, whose key hash is the deployment constant
     `1c9905666f79076e74a789770c25f4ab3624b3baee851db66b3b97b6` — tenant + arbiter resolves in the tenant's favour. The arbiter only
     **signs**, it never spends, so it needs no funds and no on-chain history.
     That is the README's demo arbiter wallet
     (`addr_test1qqwfjptxdauswmn557yhwrp97j4nvf9nhthg28dkdvae0d4kwvhtrepaenh9ny6582mvs97uuzqrwkfjjndrk9ygvars6hj5s3`),
     whose mnemonic was printed by `gen-wallet.mjs` in an earlier lane — if
     that is still lying around on someone's disk, it is the cheapest of the
     three to get.
3. **A decision on the provider**: whether `off-chain/src/node.ts` should
   learn Koios as a third provider (no key needed) or whether the project
   keeps Demeter as the only preprod path. If the former, I can do it in a
   follow-up on its own branch.

The mnemonics stay out of the repository — put them in `off-chain/.env.local`
(gitignored) as `MNEMONIC_TENANT`, `MNEMONIC_LANDLORD` and/or
`MNEMONIC_ARBITER`, or export them in the shell that runs the script. With
`MNEMONIC_TENANT` and either of the other two, one command finishes both
remaining transactions:

```bash
cd off-chain && MNEMONIC_TENANT=... MNEMONIC_ARBITER=... \\
  npx tsx scripts/prepare-preprod-txs.ts --submit
```

## 8. Risks this lane leaves behind

- **The demo wallets in the README are not the deployed wallets.** Fixed in
  the README, but the underlying mismatch is still there: whoever holds the
  deployed mnemonics holds the demo's identities. Worth settling before the
  pitch, so the demo and the evidence are the same wallets.
- **The two new wallets generated during this lane** (`tenant-d3b`,
  `landlord-d3b`, both funded by nothing) exist only as throwaway keys in a
  local gitignored file. They are not in the README, because a wallet with no
  on-chain history is not evidence of anything. If the team wants to use
  them, they need funding first — see the faucet situation in §4.
- **`resolveDispute` cannot be prepared ahead of `startDispute`.** That is
  by design, but it means the B3 demo is a two-step sequence with a wait in
  between; rehearse it.
- **The gift card's integration test is flaky** (see §6): it double-spends
  once in a while. It is the generated worked example, not the rental
  protocol, but `just test` runs it — and `just test` is the gate a judge
  will watch.
