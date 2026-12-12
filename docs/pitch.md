# RentChain — business narrative and pitch

**Cardano DevX Hackathon 2026 — Team "RentChain"**
Gonzalo Lucas Ranieri (gonzalolucasranieri@gmail.com) · Juan Martin Canguillen (jmcanguillen@gmail.com)

Repository: <https://github.com/Gonzalo-Ranieri/alquiler-cardano>
Pitch PDF: [`docs/pitch.pdf`](pitch.pdf) · Merged PR #5 (periodic-payment module): <https://github.com/Gonzalo-Ranieri/alquiler-cardano/pull/5>

This document is the written narrative behind the pitch. It answers the three
questions the Acquisition Committee asks — **who pays, how we make money, why
now** — then covers the 30-second version, the demo, the risks, and the
slide-by-slide script for the ~20-minute recorded call.

> **Read this first — every number in this document is either measured or labelled
> as an assumption.** Measured numbers carry a source. Anything we have not
> validated (users, pricing, market size) is explicitly marked **ASSUMPTION**.
> We have **no paying users and no revenue today**; every revenue figure below is
> an illustration of the mechanics, not a forecast.

---

## 1. The problem

A residential lease moves three flows of money, and today all three are handled
by a person holding someone else's money:

| Flow of money | How it works today | What breaks |
|---|---|---|
| **Security deposit** | Held by the landlord or by the agency on the landlord's behalf | It is commingled with the intermediary's own capital. Returning it depends on good faith, and there is no on-chain record of when it was taken or under which condition it can be returned. |
| **Periodic rent** | A transfer plus manual bookkeeping | Nobody holds a verifiable receipt. The payment history lives in the landlord's chat app. "He is in arrears" is an opinion, not a fact. |
| **Dispute** | Informal negotiation, or a court | Slow, expensive, and decided without access to objective payment evidence. |

Three consequences follow, and they are the ones that cost money:

1. **Counterparty risk on the deposit.** The tenant's money sits with a third
   party under no enforceable rule. The landlord cannot seize it unilaterally
   either — there is no rule, on-chain or off-chain, that says who owns it when
   the relationship breaks.
2. **Unverifiable history.** The tenant cannot prove they paid; the landlord
   cannot prove they were not paid. Both sides are negotiating from memory.
3. **Trust renegotiated every month.** Each monthly payment silently re-opens
   the question of whether the arrangement still holds.

**Why a blockchain, and why this chain.** Cardano's eUTxO model gives three
things a conventional backend does not: the contract state is a UTxO with a
datum (not a row in somebody's private database), the rule is a deterministic
validator that every node evaluates identically, and the cost of running that
rule is **predictable and small** — there is no gas auction, no gas-price spike,
and the fee is computable before you sign (see §4).

**The category.** The brief's own list of starting points is: DEXs and AMMs,
lending and borrowing, stablecoins, token launches and vesting, DAO treasuries,
multisig smart wallets, yield and staking, and **payments and escrow**. Seven of
the eight are crypto-native; exactly one — *payments and escrow* — is about
moving real money for real goods. **RWA & tokenization does not appear on that
list at all**, even though a rental contract is a textbook real-world asset:
recurring cash flow, a collateralisable deposit, a counterparty, and a term.
RentChain sits precisely in that gap — the payments-and-escrow archetype
applied to a real-world asset instead of to a token.

---

## 2. Who pays, and why they would pay us

**The payer is the landlord** — or the small agency that operates on the
landlord's behalf. That is the party who today pays an agency commission, who
today chases rent, and who today carries the risk that a tenant disputes a
deposit. The tenant is the *user* of the protocol, not the buyer: they are the
one whose money moves, and the one who benefits from a receipt they can produce
to a third party.

**Why a landlord switches.** Three reasons, in order of weight:

1. **Cost.** The traditional agency commission on a residential lease in
   Argentina is materially higher than our fee, and it is charged on the
   landlord's side by law or by practice:
   - **CABA:** the commission for a residential lease is charged to the
     **landlord**, capped at **4.15% of the total contract value** (Ley 2.340
     as amended by Ley 5.859, enforced by the IVC). On a 24-month contract
     that cap is ≈ **one month of rent**, up front.
   - **Buenos Aires province:** 1–2% per party (Ley 10.973, art. 54).
   - **Córdoba / Santa Fe:** ≈5%. **Mendoza:** ≈2.5%.
   - **Lease administration** (recurring management of an occupied property)
     is quoted at **3–10% of the monthly rent**, paid by the landlord.
   - **Short-term / furnished management** is quoted at **10–20% of gross
     monthly income**.
   - Market shorthand for a residential lease: **≈ one month of rent**.
   *(Sources: PropMove per-province table, Fichai, Roomix, Llavik, IVC — all
   cited in §7.)*
   RentChain charges **1–2% of the monthly rent**, with no upfront charge, no
   contract honorarios, and no notarial or stamp-tax pass-through.
2. **Trust.** The deposit is not "held by the agency". It is locked at a script
   address and can only leave by a rule that both sides consent to (release),
   or automatically to the tenant once the lease term has run out
   (refund-after-deadline), or by a 2-of-3 signed resolution. Neither party can
   take the money unilaterally, in either direction.
3. **Evictable history — provable non-payment.** Arrears are not a WhatsApp
   message: anyone can flag an overdue schedule on-chain, permanently, without
   moving a single satoshi. A landlord can therefore show a third party (a new
   tenant, a court, an insurer, a credit counterparty) exactly what was paid
   and exactly what was not. The history is the asset, and it is what makes
   the protocol worth paying for beyond the fee.

**A note on who we are not.** We do not replace the notary, the agency, or the
state. We are the execution layer for the money — not the legal layer.

---

## 3. How we make money

**Two pricing models, both charged to the landlord.**

| | **Plan A — % of rent** | **Plan B — flat subscription** |
|---|---|---|
| Price | **1–2% of the monthly rent**, per managed lease | **USD 10 per property per month** |
| Status | Defined in the README; rate band is our own choice | **ASSUMPTION — proposed price, not validated with landlords** |
| Breakeven | — | Plan A is cheaper for the landlord above **USD 667** of monthly rent (10 ÷ 1.5%); Plan B is cheaper below it |
| Charged to | Landlord (or the agency operating for the landlord) | Same |
| Upside | Scales with rent | Predictable revenue per property |

**The economics at a glance** (rent figures from the CABA median, below):

| Monthly rent | RentChain @1.5% | Traditional agency (amortised) | Landlord keeps |
|---|---|---|---|
| USD 600 (studio) | USD 9.00/mo | ≈ USD 25/mo (4.15%) | **+USD 16/mo, +USD 191/yr** |
| USD 750 (CABA median) | USD 11.25/mo | ≈ USD 31/mo (4.15%) | **+USD 20/mo, +USD 239/yr** |
| USD 1,024 (3-bedroom) | USD 15.36/mo | ≈ USD 43/mo (4.15%) | **+USD 27/mo, +USD 326/yr** |

*Amortised agency column: the 4.15% CABA cap applied to the total value of a
24-month contract, spread over 24 months. It excludes the one-off notarial,
stamp-tax and gestor costs, and excludes lease-administration fees where those
are charged on top (3–10% of rent). All figures are before tax; agency fees
carry 21% IVA in Argentina, and we make no claim here about how our own fee
would be taxed.*

**Our cost to serve is close to zero on-chain.** The tenant signs and pays for
the monthly rent transaction: at the worst case our payment validator spends
(memory 630,628 units, 210,702,737 CPU steps) the execution fee is **51,579
lovelace (0.052 ADA)**, and with the ~700-byte size fee the whole transaction
costs **≈0.24 ADA ≈ USD 0.03**. We could subsidise every transaction for a
year for **USD 0.36 per lease** (ASSUMPTION: we do). Our real cost is
operational: wallet onboarding, support, and an indexer.

**Illustrative bottom-up (ASSUMPTION, clearly labelled).** CABA had **4,628
active verified rental listings** on 2026-12-08 (OmniEstate index), at a
**median of USD 750/month**. If we managed a share of that stock at Plan A @1.5%:

| Managed leases | Revenue/mo (Plan A @1.5%) | Revenue/yr |
|---|---|---|
| 100 | USD 1,125 | USD 13,500 |
| 500 | USD 5,625 | USD 67,500 |
| 1,000 | USD 11,250 | USD 135,000 |
| 2,000 | USD 22,500 | USD 270,000 |

**These are not forecasts.** They assume (a) every listing is a lease we could
win, (b) the median rent applies to all of them, (c) we capture the stated
share, and (d) zero churn, zero support cost and zero collection cost. We have
**no users, no signed landlords and no validated price point**. The only number
we will defend as measured is the unit cost of the protocol itself.

**Why the fee is defensible.** The landlord's alternative is not "do nothing" —
it is an agency, a legal obligation in CABA, and a WhatsApp thread. We are
2.6×–2.8× cheaper than the amortised agency commission at the median rent, and
we additionally produce the artefact the agency cannot: a verifiable payment
history.

**Where the moat is.** Not the contract — anybody can copy a validator. The
moat is the **integration surface**: the same payment history that a landlord
pays for is the primitive a lender, an insurer, or a scoring platform will want
to consume. The README's own framing is the right one: *the history is the
asset.*

---

## 4. Why now

**1. The cost of running on-chain logic finally fits the transaction.** This is
the measured core of the argument. Cardano's fee is deterministic:
`fee = 44 lovelace/byte × size + 155,381 lovelace` base, plus script execution
priced at **0.0577 lovelace per memory unit** and **0.0000721 lovelace per CPU
step** (protocol parameters, epoch 667). Our own worst-case rent-payment
validator costs **0.052 ADA** in execution, so **one complete on-chain rent
collection costs ≈0.24 ADA ≈ USD 0.03** at ADA ≈ USD 0.13 (2026-12-10).

> **0.004% of the monthly rent.**

That number is why "why now" is a real answer and not a slogan: at a few cents
per collection, a monthly rent cycle is economically viable on-chain where, a
few years ago on a gas-auction chain, it was not. The **eUTxO** model also
means the fee is knowable *before* the landlord signs — there is no "gas price
spike" to explain to a non-crypto landlord.

**2. The gap in Cardano DeFi is exactly our category.** The brief lists eight
starting points; seven are crypto-native (DEX, lending, stablecoins, token
launches, DAO treasuries, multisig wallets, yield/staking) and one is
payments-and-escrow. **RWA & tokenization is not on the list**, yet a lease is
a real asset with recurring cash flow and a collateralisable deposit. There is
no mainstream DeFi product for it, because the incumbent — the agency — is a
legal/regulatory business, not a protocol business. That is precisely the space
a protocol can take.

**3. The on-chain tooling finally makes it cheap to build.** The mandated
toolkit (`cardano-init` + `ContractsLibrary`) gives a working monorepo — Aiken
validators, MeshJS off-chain builders, a Yaci DevKit local chain, a CIP-57
blueprint, and `just build` / `just test` as the whole interface — in one
command. The engineering cost of shipping three real validators with 75 unit
checks and 17 integration tests in three days is not a thing a team could have
done two years ago on this stack.

**4. The regulatory context creates a specific, dated wedge.** In CABA the
landlord is the one legally obliged to pay an agency commission (4.15% cap),
and the tenant is legally protected from being charged one. The DNU 70/2023
derogation of the national rent law took the national framework away while
leaving the provincial rules in place — so commission rules are now fragmented
and set locally. A protocol that is cheaper than 4.15% and jurisdiction-agnostic
is well placed exactly where the rules are least settled.

**5. The window closes on 2026-12-13 18:00 UTC.** The hackathon's submission
deadline is a hard date, and the Business Phase on 14–15 December is the only
window where the profitability case is judged. We are building the pitch into
the repository **before** that deadline, because the rules state that a pitch
already present in the final commit keeps the team in the running.

---

## 5. The 30-second pitch

> A landlord in Buenos Aires hands their tenant's security deposit to a real
> estate agency, and keeps a WhatsApp thread instead of a receipt. RentChain
> moves those three flows — deposit, monthly rent, dispute — onto Cardano
> smart contracts. The deposit locks in escrow and can only leave by mutual
> consent, by lease expiry, or by a two-of-three signed resolution. Rent is
> collected against a schedule that appends an **immutable on-chain receipt** to
> the payment history, and anyone can flag an overdue lease on-chain without
> moving money. The whole monthly collection costs about three cents. We charge
> the landlord **1–2% of the rent** — roughly a third of what an agency charges
> — and the history we generate is the artefact a lender or an insurer will
> want next.

---

## 6. How it is demonstrated

The protocol is three validators over two on-chain modules plus the scaffold's
gift-card example, driven end-to-end by the off-chain layer and exercised
against a real local chain. `deposit_escrow` is an unparameterised Plutus V3
spending validator that holds the security deposit and pays it out only on
mutual signature (`ReleaseToLandlord`), on lease expiry or mutual consent
(`RefundToTenant`), or by signed dispute resolution. `payment_schedule` is a
**one-shot minting policy**: minting requires spending a seed UTxO, so at most
one schedule can ever exist per seed, and it refuses to create a schedule that
could never be paid (non-positive amount or period, a script tenant, a
pre-filled history). `payment` is the spending validator that moves the rent
and extends the state: it requires the spent UTxO to carry exactly one schedule
token, requires exactly one output to carry exactly one schedule token at the
same script address, requires the successor output to **cover** the spent value
(no ADA or token can leave the state UTxO — this is what stops the
permissionless arrears call from draining it), requires the transaction to spend
a UTxO owned by the tenant's key (the ledger then requires the tenant's
signature), requires the rent outputs to be tagged with the schedule's own
`OutputReference` (so one payment cannot satisfy two schedules — anti
double-satisfaction), and requires `paid_at` to fall inside the transaction's
validity range, which is at most ten minutes wide, so a tenant cannot back-date
a payment or sign a month-long-valid transaction and choose later when they
"paid". The history is append-only by construction: the validator *derives* the
expected next datum from the previous one, so dropping, reordering or editing
an old receipt is rejected. `CheckArrears` flips a single boolean, moves no
funds, and is permissionless by design — anyone can attest that a schedule is
overdue. The off-chain layer (`PaymentContract` / `DepositEscrowContract` in
MeshJS) builds and signs every one of those transactions, and the CIP-57
blueprint in `blueprint/plutus.json` — not a source import — is the contract
between the on-chain and off-chain sides.

```
                          TENANT                LANDLORD                ANYBODY
                            │                      │                       │
  1. create schedule ───────┼──────► mint payment_schedule (one-shot, seeded)
                            │                      │                       │
  2. lock deposit ──────────┼──────► deposit_escrow UTxO (datum: Active, deadline)
                            │                      │                       │
  3. monthly payment ───────┼──────► payment.spend ────► rent output (tagged
                            │        · tenant's UTxO must be spent         with the
                            │        · exact amount, exact asset          schedule's
                            │        · paid_at ∈ tx validity (≤ 10 min)   OutputRef)
                            │        · history += immutable receipt       │
                            │        · next_due += period                 │
                            │                      │                       │
  4. overdue ──────────────────────────────────────────► check_arrears ───┤
                            │                      │        (permissionless,
                            │                      │         moves no funds)
                            │                      │                       │
  5. end of lease ──────────┼──────► refund_to_tenant (tx valid after deadline)
                            │   or  ├─► release_to_landlord (both sign)
                            │      └─► start_dispute ──► 2-of-3 multisig
                            │                              (landlord + tenant
                            │                               + optional arbiter)
```

```
                    ┌──────────────────────────────────────────┐
  off-chain         │  MeshJS builders (escrow.ts, payment.ts)  │
  (TypeScript)      └───────────────┬──────────────────────────┘
                    reads ──────────┼────────── reads
              blueprint/plutus.json  │        .env  (INDEXER_URL, OGMIOS_URL, …)
                    (CIP-57)         │          │  (written by the devnet; blank ⇒
                    ┌────────────────┘          │   fall back to a public provider)
                    │                           │
                    ▼                           ▼
            ┌───────────────────────────────────────────────┐
            │  on-chain (Aiken)  —  deterministic validators │
            │  deposit_escrow · payment · payment_schedule  │
            └───────────────┬───────────────────────────────┘
                            │  spend / mint is validated
                            ▼
            ┌───────────────────────────────────────────────┐
            │  chain  (Yaci DevKit locally · preprod)       │
            │  state = UTxO + datum, not a database row     │
            └───────────────────────────────────────────────┘
```

**Evidence, as measured on this repository.**

| Check | Result | How |
|---|---|---|
| Aiken unit checks | **109 checks, 0 errors, 0 warnings** | `just test-on-chain` — 51 `deposit_escrow`, 40 `payment`, 13 `escrow` types, 5 `giftcard` |
| Off-chain tests | **51 tests across 9 files** (unit + devnet integration) | `just test-off-chain` / devnet suite |
| Frontend tests | **4 suites, 20 tests** (Vitest) | `just test-frontend` |
| Blueprint | **10 compiled validators** (5 scripts × main + fallback branch) | `blueprint/plutus.json`, CIP-57 |
| Devnet round-trip | create schedule → register payment → flag arrears; and deposit → dispute → 2-of-3 resolution | Yaci DevKit, live chain |
| Preprod deployment | **Partial** — `createDeposit` (B1) and `createSchedule` (B2 mint) are on preprod; the script addresses, policy IDs and those tx hashes are in the README. The B2 spend and the B3 dispute transactions are still to be submitted | see §9 |

**Note on the 3-versus-2 honesty point.** This note was written when the third
validator — the 2-of-3 dispute multisig — was specified but not yet merged. It
has since landed: `StartDispute` moves an escrow from `Active` to `InDispute`
without moving any funds, and `ResolveDispute` pays the whole deposit to one
party once **two of three** parties (landlord, tenant, arbiter) have signed.
The arbiter is a deployment constant of the validator rather than a field of
the datum, so whoever creates the escrow cannot pick the third party of their
own dispute. A dispute no longer fails closed — it resolves by quorum, and
"the recipient must be one of the two who signed" is what keeps it honest.

---

## 7. Risks and how we handle them

| # | Risk | Why it is real | How we handle it |
|---|---|---|---|
| 1 | **No on-chain oracle for damage** | A contract cannot decide "the tenant broke the flat". Any claim that it can is a lie, and judges will check. | We do not pretend. The deposit is released only on **mutual signature**, refunded automatically **after the lease deadline**, or moved by a **2-of-3 multisig** (landlord + tenant + optional arbiter) — the minimum formalisation of "agreement with a tie-breaker". The validator **rejects** `StartDispute` rather than resolving it wrongly. |
| 2 | **Price risk if rent is denominated in a volatile native asset** | ADA moves; a rent fixed in ADA is not a rent fixed in dollars. | The rent asset is **configurable at schedule creation** — lovelace or any native asset, so a stablecoin-denominated rent is possible. The protocol does not cover the **issuer** risk of a third-party stablecoin, and we say so explicitly instead of implying it does. |
| 3 | **Legal scope is outside the protocol** | We cannot validate the lease, we cannot judge damages, we do not replace the notary, the agency or the state. | Stated as a hard boundary in the README and in the pitch: *we are the execution layer for the money, not the legal layer.* We also do not touch the legal incidence of our own fee — the commission comparison in §3 is stated before tax, and we make no claim about our tax treatment. |
| 4 | **History growth: the datum is append-only and unbounded** | Every receipt lives in the state datum, so the state UTxO grows and its **min-ADA grows with it** (≈2.6 ADA at a 450-byte output; past ~50 payments the transaction size becomes the practical limit). | Bounded today by an explicit, recorded debt. Mitigation, in order of trigger: an off-chain indexer that materialises the history for reads; a Merkle-root checkpoint of the receipt log so the on-chain datum stores a commitment rather than the full list; and per-payment receipt tokens if the history must be provable independently. |
| 5 | **No `CloseSchedule`: min-ADA stays locked at lease end** | The schedule token has no burn/close path, so the state's min-ADA is immobilised when the lease ends. | Recorded as a known debt with a trigger ("if the lease has to terminate cleanly on-chain"). It does not affect the landlord's economics — the amount is small and known — but it must be fixed before a lease can be renewed or the schedule re-used. |
| 6 | **Adoption friction: both parties need a Cardano wallet** | A landlord and a tenant who do not hold ADA cannot participate, however good the protocol is. | CIP-30 wallet connection is the planned integration point; the off-chain layer is a library so the same builders serve CLI, tests and browser. The **onboarding subsidy is quantified**: subsidising every transaction for a year costs **USD 0.36 per lease**. |
| 7 | **Revenue is entirely unvalidated** | No landlord has been asked to pay. The price band is a decision, not a finding. | Both plans are marked ASSUMPTION. The first measurable milestone is a signed letter of intent with one landlord, which converts the band into a price. Nothing in the narrative depends on the band being right: at 1–2% we are still 2.6× cheaper than the amortised agency commission. |
| 8 | **Fee is charged to the landlord, value is shared with the tenant** | If the tenant sees no benefit, they may refuse to pay on-chain at all. | The tenant's benefit is concrete and independent of our fee: a receipt they can produce to a third party, and a deposit they can prove they are owed back. The protocol does not require the tenant to accept our fee — the landlord pays it. |

**What we are not claiming.** We are not claiming the contract is copied-proof
(it is not; anybody can copy a validator), that the protocol replaces legal
tendering (it does not), that a rent in ADA is a rent in dollars (it is not),
or that we have a business (we do not — we have a working protocol and a
cost model).

---

## 8. Pitch script — ~20 minutes, 7 slides

| # | Slide | Time | Content | What must land |
|---|---|---|---|---|
| 1 | **Title / one line** | 0:00–1:00 | "RentChain — rental escrow and periodic payments on Cardano." Team name, repo link. | The name and the category: payments & escrow applied to a real-world asset (RWA). |
| 2 | **The problem** | 1:00–4:00 | The three flows of money and what breaks in each. Side-by-side: today's flow (agency holds the deposit, WhatsApp holds the history) vs. the same flow through a script. | The deposit is *someone else's money in someone's hands*; the history is *an opinion, not a fact*. Land on the missing artefact: a verifiable payment history. |
| 3 | **The solution** | 4:00–8:00 | Live demo of the three validators in sequence: create schedule → lock deposit → register payment → read state → flag arrears. Use the diagram from §6. | Show the **immutable receipt** and the **append-only history** on screen. The money moves by rule, not by trust. |
| 4 | **The architecture** | 8:00–10:30 | Aiken on-chain / MeshJS off-chain / Yaci devnet; the CIP-57 blueprint and `.env` as the *only* two couplings; 109 Aiken checks + 51 off-chain tests, `just build && just test` green. | The interface contract: components never import each other, they meet at the blueprint and at `.env`. Composable, standalone, replaceable. |
| 5 | **Business model** | 10:30–14:00 | Who pays (the landlord) and why: 1–2% of rent vs. the 4.15% CABA legal cap and 3–10% administration; the unit economics table from §3; the USD 0.03 cost per collection; the bottom-up table, flagged as illustration. | "We are 2.6× cheaper than the agency **and** we produce the receipt the agency cannot." Say plainly that there are no users yet and the price band is unvalidated. |
| 6 | **Why now** | 14:00–16:30 | The measured cost argument (0.24 ADA ≈ USD 0.03 = 0.004% of rent); the brief's category gap (7 of 8 starting points are crypto-native, RWA is absent); the fee determinism; the dated regulatory wedge (CABA 4.15%, DNU 70/2023). | The gap is real and it is measured, not asserted. |
| 7 | **Risks, moat, ask** | 16:30–20:00 | The risk table condensed to the three that matter (no damage oracle → 2-of-3; volatile-asset price risk; legal scope). The moat: the integration surface and the history as a credit/insurance primitive. The ask: preprod deployment + addresses, a frontend on preprod, and a landlord pilot. | Honesty as the closing argument: "we know exactly what this protocol does not do, and that is why you can trust what it does do." |

**Live-demo plan (for slide 3, ~3 minutes, scripted):**
1. `createSchedule` — mint the one-shot schedule token, show the policy id
   and the state UTxO with its inline datum.
2. `createDeposit` — lock the deposit at the escrow script address.
3. `registerPayment` — the tenant signs; show the tagged rent output reaching
   the landlord and the new receipt in the datum.
4. `readState` — the payment history read back **from the chain**, not from a
   database.
5. `checkArrears` — anyone flags the overdue schedule; the balance does not
   move.

**Backup, if the live demo fails:** the devnet suite (`just test-integration`)
performs exactly this round-trip on a throwaway chain. A recorded run of that
suite is a legitimate substitute, and the blueprint plus the 109 Aiken checks
carry the argument if the network is down.

---

## 9. Status: what is shipped, what is next

Stated plainly, because a technical jury will check.

**Shipped and verified at this commit**
- `deposit_escrow` validator: deposit lifecycle (create, release, refund) and
  the dispute flow — 51 Aiken checks.
- `payment_schedule` one-shot mint policy + `payment` spending validator:
  schedule creation, rent collection with immutable receipts, arrears flagging —
  40 Aiken checks, 11 off-chain unit tests.
- **B3 — the 2-of-3 dispute multisig.** `StartDispute` moves the escrow from
  `Active` to `InDispute` **without moving funds**; `ResolveDispute` pays the
  whole deposit to one party once **two of three** parties (landlord, tenant,
  arbiter) have signed, and the recipient has to be one of them. The arbiter is
  a deployment constant of the validator, so whoever creates the escrow cannot
  pick the third party of their own dispute.
- Off-chain `PaymentContract` (`createSchedule`, `registerPayment`,
  `checkArrears`, `readState`) and `DepositEscrowContract` (`createDeposit`,
  `release`, `refund`, `startDispute`, `resolveDispute`).
- 109 Aiken checks + 51 off-chain tests across 9 files + the frontend suite; a
  live devnet round-trip; a CIP-57 blueprint with 10 compiled validators.
- Specification in `spec/` (`escrow.md`, `payment.md`, `dispute.md`,
  `giftcard.md`) that moves with the code.
- **Preprod deployment, partially.** The `createDeposit` (B1) and
  `createSchedule` (B2 mint) transactions are on preprod, and the script
  addresses, policy IDs and those tx hashes are in the README.

**In flight, not yet in this commit**
- **The two remaining preprod transactions.** The rule is at least one real
  transaction per validator, and two are still missing: the B2 **spend**
  (`registerPayment`) and the B3 **dispute** (`startDispute` → `resolveDispute`
  with two signatures). Both need a provider key and the demo wallets'
  mnemonics, which are not in the repository.
- **Wiring more than one lease into the frontend.** The landlord and tenant
  screens (`just -f frontend/Justfile dev`, `.env.example` with an externally
  supplied preprod provider key) are built and tested — they read and act on
  a real escrow and payment schedule on preprod. What is not yet wired in is
  a way to *create* a new lease from the running app (`createDeposit` /
  `createSchedule` are only reachable today via the off-chain scripts, not a
  UI flow) — today's demo is a single pre-seeded lease, not a multi-lease
  product.
- **Pricing validation.** Plan B's USD 10/property/month is a proposal, not a
  finding.

**Why we are shipping the pitch now.** The rules say a team that includes its
pitch as a PDF in its final commit "is still in the running to win", and that a
team not asked to present uploads the PDF to its repository by 2026-12-15
18:00 UTC. This document and `docs/pitch.pdf` are that artefact, produced
before the submission deadline so that the fallback exists regardless of how
the Business Phase goes.

---

## 10. Sources for the external figures used above

| Figure | Value | Source | Date |
|---|---|---|---|
| CABA median rent | USD 750/month (4,628 active verified listings) | OmniEstate Buenos Aires Rent Index | 2026-12-08 |
| CABA 2-bedroom average | ARS 909,058/month | Zonaprop Index CABA | 2026-11-05 |
| CABA 2-bedroom average (listings survey) | ARS 810,000/month, median ARS 790,000 (18,388 listings) | mob | Nov 2026 |
| Agency commission, CABA residential lease | ≤ **4.15%** of total contract value, paid by the landlord; tenant may not be charged | Ley 2.340 (as amended by Ley 5.859); IVC, Buenos Aires | in force |
| Agency commission, Buenos Aires province | 1–2% per party | Ley 10.973, art. 54 | in force |
| Agency commission, other provinces | Córdoba ≈5%, Santa Fe ≈5%, Mendoza ≈2.5% | PropMove provincial table | 2026-06 |
| Lease administration fee | 3–10% of monthly rent, paid by the landlord | Fichai, Ley 10.973 admin. fees | 2026-11 |
| Short-term / furnished management | 10–20% of gross monthly income | Plato | 2026-04 |
| Market shorthand for a residential lease | ≈ one month of rent | Roomix | 2026-04 |
| ADA price | ≈ USD 0.13 | stnews live dashboard (0.1292), CoinMarketCap (0.1321), Bitget (0.1312) | 2026-12-10 |
| Cardano tx fee | `44 lovelace/byte × size + 155,381 lovelace`; typical transfer 0.17–0.20 ADA | Cardano Developer Portal — Transaction Fees | current |
| Execution-unit prices | memory 0.0577 lovelace/unit, CPU 0.0000721 lovelace/step | Cardano protocol parameters, epoch 667 | 2026-11-10 |
| min-ADA per UTxO | 4,310 lovelace/byte (UTxO cost per byte), plus a 160-byte overhead | Cardano protocol parameters, epoch 667 | 2026-11-10 |
| Hackathon brief categories | 8 starting points; "Payments and escrow"; RWA & tokenization absent | Cardano DevX Hackathon brief | 2026-12 |
| Submission rules | pitch as PDF in the final commit, or uploaded to the repository by 2026-12-15 18:00 UTC; preprod deployment with script addresses and policy IDs in the README | Official Rules, §4 (Entry) | last updated 2026-12-08 |

Internal figures — 109 Aiken checks, 51 off-chain tests across 9 files, 10
compiled validators, worst-case execution units (630,628 memory / 210,702,737
steps) — were measured in this repository with `just test` and `aiken test`.
