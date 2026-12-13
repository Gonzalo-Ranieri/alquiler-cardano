# Project status — the single source of truth

**As of:** 2026-12-13 · `master` @ `20b7a3e`
**Deadline:** 2026-12-13, 18:00 UTC (15:00 ART). **The judged commit is the one on `master`.**

Everything else under `docs/` is a record of how a lane got here. This file is
what is true *now*. If it disagrees with another document, this one wins and the
other one is stale.

---

## 1. What ships

| Phase | Tickets | State |
|---|---|---|
| 1 — on-chain validators | B1.1–B1.3 (deposit escrow), B2.1–B2.3 (periodic payments) | **done** |
| 2 — off-chain builders | C1.1–C1.3, C2.1–C2.3 | **done** |
| 3 — dispute + integration | B3 (two-of-three dispute), C3 (combined lease on a devnet) | **done** |
| 4 — frontend + preprod | D1.1, D1.2, D2.1, D2.2 (screens) · D3a, D3b (preprod) | **done** |
| 5 — pitch | E1a (narrative), E1b (PDF) | **done** |

Four validators are implemented, tested and reviewed:

| Validator | Purpose |
|---|---|
| `deposit_escrow` | Security deposit: release, refund, `StartDispute`, `ResolveDispute` (2-of-3) |
| `payment_schedule` | One-shot mint of the per-schedule thread token |
| `payment` | Rent: register a payment, append a receipt, flag arrears |
| `giftcard` / `redeem` | The generated example, kept because the repo is built on it |

---

## 2. Evidence

Run from the repository root, on a clean checkout:

```bash
export PATH="$HOME/.aiken/bin:$PATH"
just build     # 0 errors, 0 warnings, 10 validators in the blueprint
just test      # starts an ephemeral Yaci devnet and tears it down
```

| Suite | Result |
|---|---|
| Aiken unit checks | **109 checks, 0 errors, 0 warnings** |
| Off-chain (unit + devnet integration) | **55 tests passed**, 9 files |
| Frontend (Vitest) | **29 tests passed**, 4 files |
| Devnet round-trips | escrow create/release/refund, dispute open/resolve, schedule create/pay/arrears, combined lease, gift card |

The integration suites self-skip without a devnet, so “43 passed / 12 skipped”
is **not** the evidence. The evidence is the full `just test` output.

---

## 3. Preprod deployment

| Validator | Script hash / policy id | Address | Preprod tx |
|---|---|---|---|
| `deposit_escrow` (B1, first lease) | `06894386ef3d416a3de05be138241224b6d9207268567965e1f712b8` | `addr_test1wqrgjsuxau75z63aupd7zwpyzgjtdkfqwf59v7t9u8m39wqu2hxqw` | `createDeposit` `20aa84d6…` ✅ |
| `payment_schedule` (B2 mint) | `bf2bd6a3f6771247ee6aabb788a8ce11c9e020d76ae22ea6524f4f87` | `addr_test1wp6lzhf6uf5vqzpqgql5ky20394mtdj4dkk5wv6jsckp9mqgp0h0v` | `createSchedule` `aaf78bf9…` ✅ |
| `payment` (B2 spend) | same policy id | same address | `registerPayment` `5477b12a…` ✅ |
| `deposit_escrow` (B1, second lease — recovered tenant + new landlord) | same script hash | same address | `createDeposit` `5e334f52…` ✅ |
| `deposit_escrow` (B3 dispute, second lease) | same script hash | same address | `startDispute` `df9f40e4…` → `resolveDispute` `08fb2399…` ✅ |

Full hashes, explorer links and the deployment constants are in the README’s
[Preprod deployment](../README.md#preprod-deployment-d3ad3b) section. The
addresses are derived offline from the blueprint plus the arbiter key hash
(`1c9905666f79076e74a789770c25f4ab3624b3baee851db66b3b97b6`) and can be
recomputed with the snippet in that section.

---

## 4. Validator coverage — done

**All four preprod transactions are confirmed.** The hackathon rule is at
least one real transaction per validator; we have four of four.

The tenant mnemonic (held out of band, previously the only blocker) was
recovered — confirmed by deriving its address and payment key hash and
matching them against the already-funded wallet named in §3. That closed
`registerPayment` directly against the deployed schedule. The dispute path
needs a *second* signer, though, and neither the original escrow's landlord
nor its arbiter mnemonic was ever recovered, so it was closed with a **second,
independent lease** at the same script address instead (the landlord is a
datum field, not a validator parameter): the recovered tenant plus a freshly
generated landlord, `startDispute` then `resolveDispute` signed by that pair
alone (no arbiter needed).

The run that produced all of this is
`off-chain/scripts/finish-preprod-txs.ts` (already executed and on `master`):
it runs `registerPayment` first and independently of the dispute path, so a
failure in the latter could never leave the former undone, and every escrow
read goes through `readEscrowState`'s `{ tenant, landlord }` filter so the new
escrow is never confused with the first one at the shared address. Two of its
submissions hit a transient Koios outage on the submit endpoint
(`TxCmdTxSubmitConnectionError`, external to this project) and were retried
through Demeter's Blockfrost-compatible API instead (`DEMETER_API_KEY`,
`makeProvider()` in the script); one `resolveDispute` build also had to wait
on `readEscrowState`'s address-based read catching up with a UTxO that a
tx-hash-based read had already confirmed — fixed with the script's
`waitForEscrowState` poll.

`docs/plan-b-fresh-lease.md` documents a different, **not-taken** fallback for
the case where the tenant key was never recovered (a wholly fresh,
faucet-funded lease via `off-chain/scripts/run-fresh-preprod-lease.ts`). It's
kept for reference only.

---

## 5. Known limitations — say these before a judge finds them

| Limitation | What it means | Why it is acceptable here |
|---|---|---|
| **Single-lease demo** | No screen calls `createDeposit` or `createSchedule`. The console reads and acts on the deployed lease. | Both builders exist, are tested, and are what created the on-chain transactions. The deployment is single-lease by design. |
| **No per-lease identity on the escrow** | `deposit_escrow` has no one-shot token, so several escrows can share the address and an unfiltered read returns the first. | `readEscrowState` accepts a `{ tenant, landlord }` filter and the scripts use it; the on-chain token is the documented next step (`spec/escrow.md`, *Known limitation*). |
| **No split resolution** | The deposit goes to one side. | By decision: a split requires both signatures, and the arbiter could no longer break a tie. |
| **No submit step for a two-signature transaction** | The console builds and partially signs, then exports the CBOR; the second signer adds their signature in their own wallet and submits it. | That is the honest shape of a 2-of-3 flow. There is no hosted endpoint for the last step, and the demo never reaches it. |
| **Provider key in the bundle** | `VITE_DEMETER_API_KEY` is readable by anyone who loads the page. | Documented shortcut for a hackathon demo; a production deployment proxies reads through a backend (`docs/deploy-vercel.md`). |
| **No lease close** | The schedule token has no burn path, so the state UTxO’s min-ADA stays locked. | Deferred with a trigger; see `spec/payment.md`, *Out of scope*. |

---

## 6. Where to look next

| Question | Document |
|---|---|
| How do I run it? | [`README.md`](../README.md) |
| How does the deposit work? | [`spec/escrow.md`](../spec/escrow.md) |
| How do rent and receipts work? | [`spec/payment.md`](../spec/payment.md) |
| How does the dispute work? | [`spec/dispute.md`](../spec/dispute.md) |
| How is the frontend deployed? | [`docs/deploy-vercel.md`](deploy-vercel.md) |
| What is the business case? | [`docs/pitch.md`](pitch.md), [`docs/pitch.pdf`](pitch.pdf) |
| How did the preprod deployment happen? | [`docs/d3a-preprod-deploy.md`](d3a-preprod-deploy.md) |
| What are the conventions? | [`CONTRIBUTING.md`](../CONTRIBUTING.md), [`AGENTS.md`](../AGENTS.md) |
