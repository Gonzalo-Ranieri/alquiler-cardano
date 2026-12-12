//// Deposit-escrow spending validator for the RentChain protocol (ticket
//// B1.2, Phase 1 — on-chain validators).
////
//// Spends a UTxO carrying an `EscrowDatum` (the stable datum/redeemer
//// contract defined in `escrow.ak`, ticket B1.1) and enforces the state
//// transitions this ticket is scoped to:
////
//// - `ReleaseToLandlord`: pays the deposit out to the landlord. There is no
////   on-chain oracle for lease damages, so the only condition this
////   validator can itself enforce — the "agreed condition" the ticket asks
////   for — is mutual consent: both landlord and tenant must sign.
//// - `RefundToTenant`: pays the deposit back to the tenant. Valid either
////   once the lease has run its course (the transaction's validity range
////   starts strictly after `datum.deadline`, and the tenant alone signs —
////   the undisputed, default end-of-lease case), or at any time both
////   tenant and landlord sign together (an early refund both parties agree
////   to, e.g. an acknowledged landlord breach). That is the "cancellation /
////   early-breach condition" the ticket asks for.
//// - `Deposit`: always rejected as a *spend* redeemer for this script — see
////   "Why `Deposit` is not a spend check" below.
//// - `StartDispute`: moves the escrow from `Active` to `InDispute` without
////   moving any funds. Either the landlord or the tenant may open it, alone;
////   the successor output has to sit at this escrow's own address, carry at
////   least the spent value, and carry the same datum with the state changed.
//// - `ResolveDispute { to_landlord }`: settles a contested escrow. Requires
////   two of the three parties — landlord, tenant, the arbiter parameter — among
////   the transaction's required signers, and the party that receives the
////   deposit has to be one of them.
////
//// The dispute flow is specified in `spec/dispute.md`.
////
//// `ReleaseToLandlord` and `RefundToTenant` additionally require
//// `datum.state == Active`: a deposit already `Released`/`Refunded` has
//// nothing left to pay out, and a contested deposit is exited through
//// `ResolveDispute`, not through the bilateral paths.
////
//// ## Payouts are scoped to the spent escrow UTxO
////
//// `ReleaseToLandlord`, `RefundToTenant` and `ResolveDispute` all pay out
//// through `paid_to`, which only counts an output toward the payout if it
//// is both addressed to the right party *and* carries an inline datum equal
//// to `own_ref` — the `OutputReference` of the escrow UTxO this very script
//// invocation is spending. This mirrors `payment.ak`'s `paid_to_landlord`
//// (see `spec/payment.md` invariant 9): without the tag, a transaction that
//// spends several `deposit_escrow` UTxOs at once (the ledger invokes this
//// validator once per spent input, sharing one `self: Transaction` — and
//// therefore one `outputs` list — across every call) could let a single
//// shared payout output satisfy more than one escrow. See `spec/escrow.md`
//// and `spec/dispute.md` for the invariant as stated in the specs.
////
//// ## Why `Deposit` is not a spend check
////
//// In Cardano's eUTxO model a validator only runs when an existing UTxO at
//// its own script address is *spent*. Creating the first escrow UTxO means
//// paying funds from a plain wallet input to the script address — nothing
//// at this script is being spent yet, so no validator execution gates it.
//// There is also no adversary to defend against at that point: the tenant
//// who funds the escrow is only risking their own money, and cannot be
//// defrauded by the act of locking it. The transitions that *do* need
//// defending — paying the locked funds back out — are exactly
//// `ReleaseToLandlord` and `RefundToTenant` above.
////
//// So that "locks funds... with the correct initial datum" is still
//// verified rather than assumed, `is_valid_initial_deposit` below is the
//// structural check the create-deposit transaction (ticket C1.1) must
//// satisfy; it is unit-tested in this module even though it is never
//// invoked as part of a script execution. See `spec/escrow.md`.

use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/interval
use cardano/address
use cardano/address.{Address, VerificationKey}
use cardano/assets
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use escrow.{
  Active, Deposit, EscrowDatum, EscrowRedeemer, InDispute, RefundToTenant,
  ReleaseToLandlord, ResolveDispute, StartDispute,
}
use helpers.{mock_output_reference, value_covers}

validator deposit_escrow(arbiter: VerificationKeyHash) {
  spend(
    datum: Option<EscrowDatum>,
    redeemer: EscrowRedeemer,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(escrow_datum) = datum
    when redeemer is {
      ReleaseToLandlord -> validate_release(escrow_datum, self, own_ref)
      RefundToTenant -> validate_refund(escrow_datum, self, own_ref)
      // Never a valid way to spend an existing escrow UTxO — see module
      // doc comment, "Why `Deposit` is not a spend check".
      Deposit -> False
      StartDispute -> validate_start_dispute(escrow_datum, self, own_ref)
      ResolveDispute { to_landlord } ->
        validate_resolve(escrow_datum, to_landlord, arbiter, self, own_ref)
    }
  }

  else(_) {
    fail
  }
}

/// `StartDispute`: the deposit stays locked at the escrow's own address and
/// the escrow moves to `InDispute`, out of the parties' unilateral control.
///
/// Either the landlord or the tenant may open the dispute, so it cannot be
/// used to seize anything — it moves no funds. What it does is hand the
/// decision over from "both parties must agree" to the two-of-three quorum.
fn validate_start_dispute(
  datum: EscrowDatum,
  self: Transaction,
  own_ref: OutputReference,
) -> Bool {
  and {
    datum.state == Active,
    signed_by(self, datum.landlord) || signed_by(self, datum.tenant),
    disputed_successor(datum, self, own_ref),
  }
}

/// Whether the transaction leaves exactly one successor at the escrow's own
/// address, carrying at least the spent value and the same datum with the
/// state set to `InDispute`.
///
/// The successor check is what keeps a dispute from moving money: the deposit
/// cannot leave the escrow address, and the escrow's identity (amount,
/// landlord, tenant, deadline) cannot change while it is contested.
fn disputed_successor(
  datum: EscrowDatum,
  self: Transaction,
  own_ref: OutputReference,
) -> Bool {
  when list.find(self.inputs, fn(input) { input.output_reference == own_ref }) is {
    None -> False
    Some(own_input) ->
      when list.filter(self.outputs, fn(output) { output.address == own_input.output.address }) is {
        [successor] ->
          and {
            value_covers(own_input.output.value, successor.value),
            carries_disputed_datum(successor, datum),
          }
        _ -> False
      }
  }
}

/// Whether the output carries the escrow's own datum, inline, with the state
/// set to `InDispute` and every other field unchanged.
fn carries_disputed_datum(successor: Output, datum: EscrowDatum) -> Bool {
  when successor.datum is {
    InlineDatum(raw) -> {
      expect disputed: EscrowDatum = raw
      disputed == EscrowDatum { ..datum, state: InDispute }
    }
    _ -> False
  }
}

/// `ResolveDispute`: the deposit is paid out to one of the parties, but only
/// with a two-of-three quorum — the landlord, the tenant and the arbiter —
/// among the transaction's required signers, and only if the party that
/// receives the money is one of the two that signed.
///
/// Requiring the recipient to sign keeps the escrow's standing rule that
/// money only moves to a party that agreed: without it, the tenant and the
/// arbiter could redirect the deposit to the landlord, and the landlord and
/// the arbiter to the tenant, without the recipient ever consenting.
fn validate_resolve(
  datum: EscrowDatum,
  to_landlord: Bool,
  arbiter: VerificationKeyHash,
  self: Transaction,
  own_ref: OutputReference,
) -> Bool {
  let recipient = if to_landlord { datum.landlord } else { datum.tenant }
  and {
    datum.state == InDispute,
    approvals(datum, arbiter, self) >= 2,
    signed_by(self, recipient),
    paid_to(self.outputs, recipient, own_ref) >= datum.deposit_amount,
  }
}

/// How many of {landlord, tenant, arbiter} are among the transaction's
/// required signers.
///
/// Counted over *distinct* parties: a deployment whose arbiter happens to be
/// the landlord must not count the same key twice, or one signature would
/// look like a quorum.
fn approvals(
  datum: EscrowDatum,
  arbiter: VerificationKeyHash,
  self: Transaction,
) -> Int {
  let landlord_signed = signed_by(self, datum.landlord)
  let tenant_signed = signed_by(self, datum.tenant)
  let arbiter_signed = list.has(self.extra_signatories, arbiter)
  let arbiter_is_landlord = party_vkh(datum.landlord) == Some(arbiter)
  let arbiter_is_tenant = party_vkh(datum.tenant) == Some(arbiter)
  (if landlord_signed { 1 } else { 0 })
    + (if tenant_signed { 1 } else { 0 })
    + (if arbiter_signed && !arbiter_is_landlord && !arbiter_is_tenant {
      1
    } else {
      0
    })
}

/// The key hash of a key-based party, if it has one. A script-controlled
/// party has no key, so it can neither sign nor count toward the quorum.
fn party_vkh(party: Address) -> Option<VerificationKeyHash> {
  when party.payment_credential is {
    VerificationKey(vkh) -> Some(vkh)
    _ -> None
  }
}

/// `ReleaseToLandlord`: the deposit is still `Active`, and both parties
/// have signed (the only chain-enforceable form of "the agreed condition
/// is met" without a damages oracle), and the landlord is actually paid at
/// least the escrowed amount.
fn validate_release(
  datum: EscrowDatum,
  self: Transaction,
  own_ref: OutputReference,
) -> Bool {
  and {
    datum.state == Active,
    signed_by(self, datum.landlord),
    signed_by(self, datum.tenant),
    paid_to(self.outputs, datum.landlord, own_ref) >= datum.deposit_amount,
  }
}

/// `RefundToTenant`: the deposit is still `Active`, the tenant is actually
/// paid at least the escrowed amount, and either the lease has run its
/// course (validity range entirely after `deadline`, tenant signs alone) or
/// both parties agree to an earlier refund (both sign, regardless of time).
fn validate_refund(
  datum: EscrowDatum,
  self: Transaction,
  own_ref: OutputReference,
) -> Bool {
  let lease_ended = interval.is_entirely_after(self.validity_range, datum.deadline)
  let both_signed = signed_by(self, datum.tenant) && signed_by(self, datum.landlord)
  and {
    datum.state == Active,
    signed_by(self, datum.tenant),
    lease_ended || both_signed,
    paid_to(self.outputs, datum.tenant, own_ref) >= datum.deposit_amount,
  }
}

/// Whether `party` is among the transaction's required signers. A
/// script-controlled address can never satisfy this: landlord/tenant are
/// expected to be key-based addresses for this MVP, and there is no
/// signature to check for a script credential.
fn signed_by(self: Transaction, party: Address) -> Bool {
  when party_vkh(party) is {
    Some(vkh) -> list.has(self.extra_signatories, vkh)
    None -> False
  }
}

/// Total lovelace paid to `party` by outputs tagged with this escrow's own
/// `OutputReference` (summed, not just the first match, so a payout split
/// across several correctly-tagged outputs to the same party still counts).
///
/// The tag scopes the payout to the one escrow UTxO being spent: mirrors
/// `payment.ak`'s `paid_to_landlord` (see that function's doc comment and
/// `spec/payment.md` invariant 9). Without it, a transaction spending
/// several `deposit_escrow` UTxOs at once shares one `outputs` list across
/// every validator invocation, and an output merely addressed to `party`
/// — with no binding to which escrow it pays for — could satisfy more than
/// one escrow from a single payout.
fn paid_to(outputs: List<Output>, party: Address, own_ref: OutputReference) -> Int {
  let tag: Data = own_ref
  outputs
    |> list.filter(fn(output) { output.address == party && output.datum == InlineDatum(tag) })
    |> list.foldr(0, fn(output, acc) { acc + assets.lovelace_of(output.value) })
}

/// Structural check for a freshly created escrow deposit output: the datum
/// the create-deposit transaction (ticket C1.1) must produce. Not wired
/// into the `spend` handler above — see the module doc comment.
pub fn is_valid_initial_deposit(
  datum: EscrowDatum,
  locked_lovelace: Int,
) -> Bool {
  and {
    datum.state == Active,
    datum.deposit_amount > 0,
    datum.deposit_amount == locked_lovelace,
    datum.deadline > 0,
    datum.landlord != datum.tenant,
  }
}

// --------------------------------- TESTS --------------------------------------
// --------------------------------------------------------------------------------

const landlord_vkh =
  #"11111111111111111111111111111111111111111111111111111111"

const tenant_vkh =
  #"22222222222222222222222222222222222222222222222222222222"

/// The arbiter's key hash: a deployment constant of the validator, so the
/// third party of the two-of-three quorum cannot be chosen by whoever
/// creates the escrow.
const arbiter_vkh =
  #"77777777777777777777777777777777777777777777777777777777"

fn test_landlord() -> Address {
  address.from_verification_key(landlord_vkh)
}

fn test_tenant() -> Address {
  address.from_verification_key(tenant_vkh)
}

fn test_datum() -> EscrowDatum {
  EscrowDatum {
    deposit_amount: 50_000_000,
    landlord: test_landlord(),
    tenant: test_tenant(),
    deadline: 1_000_000,
    state: Active,
  }
}

/// A payout output tagged with `own_ref`, mirroring `payment_helpers.ak`'s
/// `rent_output` — `payout_output(party, lovelace, mock_output_reference(0))`
/// is the correctly-tagged payout for a `spend` call made with
/// `mock_output_reference(0)` as its own `own_ref`.
fn payout_output(party: Address, lovelace: Int, own_ref: OutputReference) -> Output {
  let tag: Data = own_ref
  Output {
    address: party,
    value: assets.from_lovelace(lovelace),
    datum: InlineDatum(tag),
    reference_script: None,
  }
}

/// An untagged payout output (`NoDatum`), for tests that specifically need
/// to prove an untagged output does *not* count toward any escrow's payout.
fn untagged_payout_output(party: Address, lovelace: Int) -> Output {
  Output {
    address: party,
    value: assets.from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

// --- happy path: ReleaseToLandlord with mutual consent ---

test success_release_to_landlord_with_both_signatures() {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh, tenant_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

// --- rejection: ReleaseToLandlord missing the tenant's signature ---

test fail_release_to_landlord_without_tenant_signature() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

// --- happy path: RefundToTenant after the lease deadline, tenant alone ---

test success_refund_to_tenant_after_deadline() {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [tenant_vkh],
      outputs: [payout_output(datum.tenant, datum.deposit_amount, mock_output_reference(0))],
      validity_range: interval.after(datum.deadline + 1),
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), RefundToTenant, mock_output_reference(0), tx)
}

// --- happy path: RefundToTenant before the deadline, both parties agree ---

test success_refund_to_tenant_early_with_both_signatures() {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [tenant_vkh, landlord_vkh],
      outputs: [payout_output(datum.tenant, datum.deposit_amount, mock_output_reference(0))],
      validity_range: interval.before(datum.deadline - 1),
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), RefundToTenant, mock_output_reference(0), tx)
}

// --- rejection: RefundToTenant before the deadline, tenant alone (no landlord
// consent and the lease hasn't ended) ---

test fail_refund_to_tenant_early_without_landlord_signature() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [tenant_vkh],
      outputs: [payout_output(datum.tenant, datum.deposit_amount, mock_output_reference(0))],
      validity_range: interval.before(datum.deadline - 1),
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), RefundToTenant, mock_output_reference(0), tx)
}

// --- rejection: payout short-changes the recipient ---

test fail_release_to_landlord_with_insufficient_payout() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh, tenant_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount - 1, mock_output_reference(0))],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

// --- rejection: a non-Active escrow has nothing left to release ---

test fail_release_to_landlord_when_already_released() fail {
  let datum = EscrowDatum { ..test_datum(), state: escrow.Released }
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh, tenant_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

// --- rejection: resolving needs a contested escrow, a quorum and a payout.
//
// This is the weakest of the resolve rejections and it is kept only as a
// smoke alarm: an empty transaction satisfies none of the three conditions at
// once, so it would still pass if `validate_resolve` were deleted outright.
// The conditions are each isolated in the `fail_resolve_dispute_*` tests
// below, which is where the real coverage is.

test fail_resolve_dispute_without_quorum_or_payout() fail {
  let datum = test_datum()
  deposit_escrow.spend(arbiter_vkh, 
    Some(datum),
    ResolveDispute { to_landlord: True },
    mock_output_reference(0),
    placeholder,
  )
}

// --- StartDispute: the deposit freezes in place and the state moves -------

/// The address the deposit is locked at. The validator never checks that it
/// is a script address -- it compares the spent input's address with the
/// successor's -- but a script address keeps the test honest about what the
/// escrow's own address is.
fn escrow_address() -> Address {
  address.from_script(#"66666666666666666666666666666666666666666666666666666666")
}

/// The escrow UTxO a dispute is opened from: the deposit, at the escrow's own
/// address.
fn escrow_input() -> Input {
  Input {
    output_reference: mock_output_reference(0),
    output: Output {
      address: escrow_address(),
      value: assets.from_lovelace(50_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

/// The successor a dispute must produce: the same address, the same value,
/// and the same datum with the state set to `InDispute`.
fn dispute_successor(datum: EscrowDatum) -> Output {
  Output {
    address: escrow_address(),
    value: assets.from_lovelace(50_000_000),
    datum: InlineDatum(EscrowDatum { ..datum, state: InDispute }),
    reference_script: None,
  }
}

test success_start_dispute_by_landlord() {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input()],
      extra_signatories: [landlord_vkh],
      outputs: [dispute_successor(datum)],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), StartDispute, mock_output_reference(0), tx)
}

test success_start_dispute_by_tenant() {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input()],
      extra_signatories: [tenant_vkh],
      outputs: [dispute_successor(datum)],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), StartDispute, mock_output_reference(0), tx)
}

test fail_start_dispute_without_a_party() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input()],
      extra_signatories: [],
      outputs: [dispute_successor(datum)],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), StartDispute, mock_output_reference(0), tx)
}

test fail_start_dispute_when_already_in_dispute() fail {
  let datum = EscrowDatum { ..test_datum(), state: escrow.InDispute }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input()],
      extra_signatories: [landlord_vkh],
      outputs: [dispute_successor(datum)],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), StartDispute, mock_output_reference(0), tx)
}

test fail_start_dispute_when_already_released() fail {
  let datum = EscrowDatum { ..test_datum(), state: escrow.Released }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input()],
      extra_signatories: [landlord_vkh],
      outputs: [dispute_successor(datum)],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), StartDispute, mock_output_reference(0), tx)
}

/// A dispute moves no funds: the successor must carry at least what the
/// spent UTxO carried.
test fail_start_dispute_drops_the_deposit() fail {
  let datum = test_datum()
  let short =
    Output {
      address: escrow_address(),
      value: assets.from_lovelace(49_999_999),
      datum: InlineDatum(EscrowDatum { ..datum, state: InDispute }),
      reference_script: None,
    }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input()],
      extra_signatories: [landlord_vkh],
      outputs: [short],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), StartDispute, mock_output_reference(0), tx)
}

/// A dispute cannot strand the deposit either: the successor has to be at
/// the escrow's own address, so the funds cannot leave it.
test fail_start_dispute_moves_the_funds_out() fail {
  let datum = test_datum()
  let elsewhere =
    Output {
      address: test_landlord(),
      value: assets.from_lovelace(50_000_000),
      datum: InlineDatum(EscrowDatum { ..datum, state: InDispute }),
      reference_script: None,
    }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input()],
      extra_signatories: [landlord_vkh],
      outputs: [elsewhere],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), StartDispute, mock_output_reference(0), tx)
}

// --- rejection: Deposit is never a valid redeemer to spend an existing UTxO ---

test fail_deposit_is_never_a_valid_spend() fail {
  let datum = test_datum()
  deposit_escrow.spend(arbiter_vkh, Some(datum), Deposit, mock_output_reference(0), placeholder)
}

// --- "create deposit" structural checks (ticket C1.1 builds against these;
// see the module doc comment for why this isn't a spend-validator check) ---

test success_valid_initial_deposit() {
  is_valid_initial_deposit(test_datum(), 50_000_000)
}

test fail_initial_deposit_with_mismatched_locked_value() {
  !is_valid_initial_deposit(test_datum(), 40_000_000)
}

test fail_initial_deposit_not_active() {
  let datum = EscrowDatum { ..test_datum(), state: escrow.InDispute }
  !is_valid_initial_deposit(datum, 50_000_000)
}

test fail_initial_deposit_same_landlord_and_tenant() {
  let datum = EscrowDatum { ..test_datum(), tenant: test_landlord() }
  !is_valid_initial_deposit(datum, 50_000_000)
}

// --- rejection: a non-positive deposit amount is never valid, even when it
// matches the (equally non-positive) locked value ---

test fail_initial_deposit_with_zero_amount() {
  let datum = EscrowDatum { ..test_datum(), deposit_amount: 0 }
  !is_valid_initial_deposit(datum, 0)
}

// --- rejection: a non-positive deadline is never valid ---

test fail_initial_deposit_with_zero_deadline() {
  let datum = EscrowDatum { ..test_datum(), deadline: 0 }
  !is_valid_initial_deposit(datum, 50_000_000)
}

// --- gap (B1.3 audit): RefundToTenant has no test for the Active-state
// precondition, unlike ReleaseToLandlord's
// `fail_release_to_landlord_when_already_released` above. A deposit that's
// already Refunded has nothing left to pay out. ---

test fail_refund_to_tenant_when_already_refunded() fail {
  let datum = EscrowDatum { ..test_datum(), state: escrow.Refunded }
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [tenant_vkh],
      outputs: [payout_output(datum.tenant, datum.deposit_amount, mock_output_reference(0))],
      validity_range: interval.after(datum.deadline + 1),
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), RefundToTenant, mock_output_reference(0), tx)
}

// --- gap (B1.3 audit): RefundToTenant has no test for an insufficient
// payout amount, unlike ReleaseToLandlord's
// `fail_release_to_landlord_with_insufficient_payout` above. ---

test fail_refund_to_tenant_with_insufficient_payout() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [tenant_vkh],
      outputs: [payout_output(datum.tenant, datum.deposit_amount - 1, mock_output_reference(0))],
      validity_range: interval.after(datum.deadline + 1),
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), RefundToTenant, mock_output_reference(0), tx)
}

// --- gap (B1.3 audit): the tenant's signature is unconditionally required
// for RefundToTenant (`signed_by(self, datum.tenant)` is a bare `and`
// operand, not folded into the lease_ended/both_signed branch). The existing
// rejection test only exercises the "early, no landlord consent" branch —
// never "lease ended, but the tenant themselves never signed". ---

test fail_refund_to_tenant_after_deadline_without_tenant_signature() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh],
      outputs: [payout_output(datum.tenant, datum.deposit_amount, mock_output_reference(0))],
      validity_range: interval.after(datum.deadline + 1),
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), RefundToTenant, mock_output_reference(0), tx)
}

// --- gap (B1.3 audit): `fail_release_to_landlord_with_insufficient_payout`
// only exercises a short-changed payout to the *correct* address. A payout
// of the full amount to the *wrong* address entirely (e.g. back to the
// tenant) is a distinct scenario the ticket calls out explicitly. ---

test fail_release_to_landlord_paid_to_wrong_address() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh, tenant_vkh],
      outputs: [payout_output(datum.tenant, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

// --- gap (B1.3 audit): same as above, for RefundToTenant — full amount
// paid to the landlord instead of the tenant. ---

test fail_refund_to_tenant_paid_to_wrong_address() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [tenant_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount, mock_output_reference(0))],
      validity_range: interval.after(datum.deadline + 1),
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), RefundToTenant, mock_output_reference(0), tx)
}

// --- gap (B1.3 audit): a missing output altogether (as opposed to an
// insufficient or misdirected one) — e.g. a transaction that burns through
// signers and validity range correctly but produces no payout output at
// all. ---

test fail_release_to_landlord_with_no_outputs() fail {
  let datum = test_datum()
  let tx =
    Transaction { ..placeholder, extra_signatories: [landlord_vkh, tenant_vkh] }
  deposit_escrow.spend(arbiter_vkh, Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

// ===================== STAGING INTEGRATION AUDIT (test/staging-integration-audit) =====================
//
// Confirmed double-satisfaction vulnerability, flagged as a risk during the
// B1.3 audit (PR #3, commit fadd487) and closed by this branch
// (fix/escrow-own-ref-tagging). `paid_to` used to sum every output in the
// *whole transaction* that was addressed to `party`, with no binding to the
// specific escrow UTxO being spent. Cardano lets one transaction spend
// several UTxOs — including several different `deposit_escrow` UTxOs — at
// once, invoking this validator once per spent input but sharing one
// `self: Transaction` (and therefore one set of `outputs`) across every
// call. So a single payout output to a landlord used to be counted in full
// by *every* `ReleaseToLandlord` call in that transaction, not divided or
// reserved per escrow.
//
// The fix mirrors the payment validator (`validators/payment.ak`,
// `paid_to_landlord`), which has always tied every payout to `own_ref` via
// an inline-datum tag for exactly this reason (see its doc comment and
// `spec/payment.md` invariant 9, "Schedule-scoped rent"). `paid_to` now
// takes `own_ref` and only counts an output that is both addressed to
// `party` and carries `InlineDatum(own_ref)`; `spec/escrow.md` and
// `spec/dispute.md` state the same invariant for this validator.
//
// The three tests below construct one transaction that spends two distinct
// escrow UTxOs (two different leases) for the same landlord/tenant, with
// only ONE payout output — tagged to only ONE of the two escrows — and call
// `deposit_escrow.spend` once per escrow against that shared transaction —
// exactly how the ledger would invoke this script twice in one real
// transaction. Before the fix both calls returned `True`, i.e. the
// validator approved both "releases" even though the landlord was paid
// once, not twice. After the fix, only the call whose `own_ref` matches the
// output's tag succeeds; the other is correctly rejected. This is not a
// contrived input: `ReleaseToLandlord` and `RefundToTenant` are driven
// entirely by `self.outputs` and `self.extra_signatories`, both
// transaction-wide, so the tag is the only thing that lets
// `validate_release`/`validate_refund` tell the two calls apart.
//
// A live Yaci devnet could not be brought up in the audit sandbox (no Docker
// daemon; `yaci-devkit`'s own JVM process fails to fetch the `cardano-node`
// binary over TLS from this network). These tests instead invoke the actual
// compiled validator entry point directly — the same function the ledger
// calls per spent input — which is the concrete, executable proof the audit
// ticket asked for, short of a full submitted devnet transaction.

/// Two escrows, same landlord, same deposit amount, one shared transaction,
/// but only ONE payout output — tagged with escrow A's own reference. Before
/// the fix, that single output for `deposit_amount` was accepted as the
/// payout for BOTH escrows (the landlord should receive `deposit_amount` per
/// escrow, i.e. two separate payouts). After the fix, only escrow A's call
/// (whose `own_ref` matches the output's tag) is approved; escrow B's call —
/// spending a different UTxO, with no payout output tagged to it — is
/// correctly rejected.
test fix_two_escrows_same_landlord_cannot_share_one_payout() {
  let datum_a = test_datum()
  let datum_b = EscrowDatum { ..test_datum(), deadline: test_datum().deadline + 1 }
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh, tenant_vkh],
      outputs: [payout_output(datum_a.landlord, datum_a.deposit_amount, mock_output_reference(0))],
    }
  let escrow_a_approved =
    deposit_escrow.spend(arbiter_vkh, Some(datum_a), ReleaseToLandlord, mock_output_reference(0), tx)
  let escrow_b_approved =
    deposit_escrow.spend(arbiter_vkh, Some(datum_b), ReleaseToLandlord, mock_output_reference(1), tx)
  // FIXED: the tagged output satisfies only the escrow it is tagged for.
  and { escrow_a_approved, !escrow_b_approved }
}

/// Same shape, but the two leases have different deposit amounts and the
/// single, A-tagged output only covers the larger one. Before the fix, any
/// output at least as large as the *larger* `deposit_amount` let an attacker
/// drain an unlimited number of same-landlord escrows from one payout, as
/// long as each individual `deposit_amount` fit under it — this demonstrated
/// the hole wasn't an artifact of equal amounts. After the fix, the smaller
/// escrow's call is rejected regardless of the amount, because the output
/// isn't tagged to its own reference.
test fix_two_escrows_same_landlord_unequal_amounts_cannot_share_one_payout() {
  let datum_big = EscrowDatum { ..test_datum(), deposit_amount: 50_000_000 }
  let datum_small = EscrowDatum { ..test_datum(), deposit_amount: 1_000_000, deadline: test_datum().deadline + 1 }
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh, tenant_vkh],
      // Only the bigger escrow's own, correctly-tagged payout is present.
      outputs: [payout_output(datum_big.landlord, datum_big.deposit_amount, mock_output_reference(0))],
    }
  let big_approved =
    deposit_escrow.spend(arbiter_vkh, Some(datum_big), ReleaseToLandlord, mock_output_reference(0), tx)
  let small_approved =
    deposit_escrow.spend(arbiter_vkh, Some(datum_small), ReleaseToLandlord, mock_output_reference(1), tx)
  // FIXED: the small escrow can no longer reuse the big escrow's payout.
  and { big_approved, !small_approved }
}

/// The same fix on the `RefundToTenant` side: two leases for the same
/// tenant (past their respective deadlines, so each qualifies unilaterally),
/// one refund output tagged only to escrow A. Before the fix both calls were
/// approved; after the fix only escrow A's is.
test fix_two_escrows_same_tenant_cannot_share_one_refund() {
  let datum_a = test_datum()
  let datum_b = EscrowDatum { ..test_datum(), deadline: test_datum().deadline + 1 }
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [tenant_vkh],
      outputs: [payout_output(datum_a.tenant, datum_a.deposit_amount, mock_output_reference(0))],
      validity_range: interval.after(datum_b.deadline + 1),
    }
  let escrow_a_approved =
    deposit_escrow.spend(arbiter_vkh, Some(datum_a), RefundToTenant, mock_output_reference(0), tx)
  let escrow_b_approved =
    deposit_escrow.spend(arbiter_vkh, Some(datum_b), RefundToTenant, mock_output_reference(1), tx)
  // FIXED: both calls approve from the same single output no longer holds.
  and { escrow_a_approved, !escrow_b_approved }
}

/// The fix must not break the legitimate case: one transaction that spends
/// two different escrows for the same landlord, each with its own
/// correctly-tagged payout output, must succeed for BOTH — two leases
/// settling in the same transaction is ordinary, not an attack.
test success_two_escrows_same_landlord_each_with_own_tagged_payout() {
  let datum_a = test_datum()
  let datum_b = EscrowDatum { ..test_datum(), deadline: test_datum().deadline + 1 }
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh, tenant_vkh],
      outputs: [
        payout_output(datum_a.landlord, datum_a.deposit_amount, mock_output_reference(0)),
        payout_output(datum_b.landlord, datum_b.deposit_amount, mock_output_reference(1)),
      ],
    }
  let escrow_a_approved =
    deposit_escrow.spend(arbiter_vkh, Some(datum_a), ReleaseToLandlord, mock_output_reference(0), tx)
  let escrow_b_approved =
    deposit_escrow.spend(arbiter_vkh, Some(datum_b), ReleaseToLandlord, mock_output_reference(1), tx)
  and { escrow_a_approved, escrow_b_approved }
}

/// An untagged payout (`NoDatum`, as every payout output was built before
/// this fix) no longer counts toward any escrow's payout at all, even the
/// one it was clearly intended for.
test fail_release_to_landlord_with_untagged_payout() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh, tenant_vkh],
      outputs: [untagged_payout_output(datum.landlord, datum.deposit_amount)],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

// --- edge-case sweep: zero / non-positive deposit_amount at spend time -----
//
// `is_valid_initial_deposit` requires `deposit_amount > 0`, but — per this
// module's own "Why `Deposit` is not a spend check" design — nothing in the
// `spend` handler enforces that check. A create-deposit transaction that
// doesn't go through `off-chain/src/escrow.ts`'s `assertValidInitialDeposit`
// (a different/buggy client, or a hand-built transaction) can lock any
// `EscrowDatum` shape at the script address, including `deposit_amount <= 0`.
// `validate_release`/`validate_refund` only ever check
// `paid_to(...) >= datum.deposit_amount`, which is trivially true for an
// empty or near-empty payout once `deposit_amount` is zero or negative.

/// A zero-amount escrow releases to the landlord with NO payout output at
/// all, and both signatures are still all that's required.
test zero_amount_release_needs_no_payout() {
  let datum = EscrowDatum { ..test_datum(), deposit_amount: 0 }
  let tx =
    Transaction { ..placeholder, extra_signatories: [landlord_vkh, tenant_vkh], outputs: [] }
  deposit_escrow.spend(arbiter_vkh, Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

/// Same hole, `RefundToTenant` side, after the deadline.
test zero_amount_refund_needs_no_payout() {
  let datum = EscrowDatum { ..test_datum(), deposit_amount: 0 }
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [tenant_vkh],
      outputs: [],
      validity_range: interval.after(datum.deadline + 1),
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), RefundToTenant, mock_output_reference(0), tx)
}

/// A negative `deposit_amount` is worse still: `paid_to(...) >= negative` is
/// always true, so the check is satisfied even with a payout smaller than
/// what any honestly-created escrow of this shape would ever require.
test negative_amount_release_needs_no_payout() {
  let datum = EscrowDatum { ..test_datum(), deposit_amount: -5_000_000 }
  let tx =
    Transaction { ..placeholder, extra_signatories: [landlord_vkh, tenant_vkh], outputs: [] }
  deposit_escrow.spend(arbiter_vkh, Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

// --- edge-case sweep: landlord and tenant are the same key -----------------
//
// `is_valid_initial_deposit` requires `landlord != tenant`, but again that
// check is off-chain-only (see above). `signed_by` only checks whether a
// `VerificationKeyHash` is present in `extra_signatories`; if `landlord` and
// `tenant` carry the same key hash, `signed_by(self, datum.landlord)` and
// `signed_by(self, datum.tenant)` are the exact same lookup. The "mutual
// consent" design intent (two independent parties must agree) collapses to
// one party's signature.

test identical_landlord_and_tenant_release_needs_one_signature() {
  let datum = EscrowDatum { ..test_datum(), tenant: test_landlord() }
  let tx =
    Transaction {
      ..placeholder,
      // Only ONE signature on the transaction — the shared key.
      extra_signatories: [landlord_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

// --- edge-case sweep: deadline exactly at the validity-range boundary ------
//
// Existing coverage only exercises `RefundToTenant`'s "lease ended" branch
// strictly after (`deadline + 1`) or strictly before (`deadline - 1`) the
// deadline. This closes the gap at the boundary itself: a validity range
// that starts exactly AT `datum.deadline` (not one tick after it).

test refund_lease_ended_boundary_validity_starts_at_deadline() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [tenant_vkh],
      outputs: [payout_output(datum.tenant, datum.deposit_amount, mock_output_reference(0))],
      // Starts AT the deadline, not after it.
      validity_range: interval.after(datum.deadline),
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), RefundToTenant, mock_output_reference(0), tx)
}
// Actual result: `interval.is_entirely_after` is a strict comparison, so a
// validity range starting exactly at `deadline` is NOT considered "entirely
// after" it — this call correctly FAILS (the `fail` annotation above holds).
// The boundary is therefore exactly where the spec implies it should be
// ("entirely after `datum.deadline`"); this test exists to pin that down
// with a concrete case rather than leave it to inference from the two
// existing off-by-one tests.

// --- edge-case sweep: InDispute is a dead end for both terminal actions ----
//
// Existing tests cover `ReleaseToLandlord` from `Released` and
// `RefundToTenant` from `Refunded`. Neither covers the third non-`Active`
// state, `InDispute` — reachable once `StartDispute` exists (ticket B3) but
// already representable in `EscrowDatum` today.

test fail_release_to_landlord_when_in_dispute() fail {
  let datum = EscrowDatum { ..test_datum(), state: escrow.InDispute }
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh, tenant_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

test fail_refund_to_tenant_when_in_dispute() fail {
  let datum = EscrowDatum { ..test_datum(), state: escrow.InDispute }
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [tenant_vkh],
      outputs: [payout_output(datum.tenant, datum.deposit_amount, mock_output_reference(0))],
      validity_range: interval.after(datum.deadline + 1),
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), RefundToTenant, mock_output_reference(0), tx)
}

// --- edge-case sweep: an extra, unrelated output alongside the payout -----
//
// Sanity check (expected to pass, and does): `paid_to` sums every output
// addressed to `party`, so an extra output to some third address, alongside
// a correct and sufficient payout, does not block a legitimate release.

test success_release_to_landlord_with_extra_unrelated_output() {
  let datum = test_datum()
  let bystander =
    address.from_verification_key(
      #"99999999999999999999999999999999999999999999999999999999",
    )
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh, tenant_vkh],
      outputs: [
        payout_output(bystander, 1_000_000, mock_output_reference(0)),
        payout_output(datum.landlord, datum.deposit_amount, mock_output_reference(0)),
      ],
    }
  deposit_escrow.spend(arbiter_vkh, Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}
// ===================== END STAGING INTEGRATION AUDIT =====================

// --- ResolveDispute: the two-of-three quorum ------------------------------

/// A key that is none of the three parties.
const stranger_vkh =
  #"88888888888888888888888888888888888888888888888888888888"

/// The escrow UTxO a dispute is resolved from: the deposit, at the escrow's
/// own address, already contested.
fn disputed_input() -> Input {
  Input {
    output_reference: mock_output_reference(0),
    output: Output {
      address: escrow_address(),
      value: assets.from_lovelace(50_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

/// The escrow's datum in the contested state.
fn disputed_datum() -> EscrowDatum {
  EscrowDatum { ..test_datum(), state: InDispute }
}

test success_resolve_dispute_to_landlord_with_landlord_and_arbiter() {
  let datum = disputed_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [disputed_input()],
      extra_signatories: [landlord_vkh, arbiter_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(
    arbiter_vkh,
    Some(datum),
    ResolveDispute { to_landlord: True },
    mock_output_reference(0),
    tx,
  )
}

test success_resolve_dispute_to_tenant_with_tenant_and_arbiter() {
  let datum = disputed_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [disputed_input()],
      extra_signatories: [tenant_vkh, arbiter_vkh],
      outputs: [payout_output(datum.tenant, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(
    arbiter_vkh,
    Some(datum),
    ResolveDispute { to_landlord: False },
    mock_output_reference(0),
    tx,
  )
}

test success_resolve_dispute_with_both_parties() {
  let datum = disputed_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [disputed_input()],
      extra_signatories: [landlord_vkh, tenant_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(
    arbiter_vkh,
    Some(datum),
    ResolveDispute { to_landlord: True },
    mock_output_reference(0),
    tx,
  )
}

/// The DoD's rejection case: one signature is not a quorum.
test fail_resolve_dispute_with_one_signature() fail {
  let datum = disputed_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [disputed_input()],
      extra_signatories: [landlord_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(
    arbiter_vkh,
    Some(datum),
    ResolveDispute { to_landlord: True },
    mock_output_reference(0),
    tx,
  )
}

test fail_resolve_dispute_when_not_in_dispute() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [disputed_input()],
      extra_signatories: [landlord_vkh, arbiter_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(
    arbiter_vkh,
    Some(datum),
    ResolveDispute { to_landlord: True },
    mock_output_reference(0),
    tx,
  )
}

/// The party that receives the deposit has to be one of the two who sign it:
/// the arbiter and the tenant cannot push the money to the landlord.
test fail_resolve_dispute_to_landlord_without_the_landlord() fail {
  let datum = disputed_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [disputed_input()],
      extra_signatories: [tenant_vkh, arbiter_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(
    arbiter_vkh,
    Some(datum),
    ResolveDispute { to_landlord: True },
    mock_output_reference(0),
    tx,
  )
}

test fail_resolve_dispute_without_payout() fail {
  let datum = disputed_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [disputed_input()],
      extra_signatories: [landlord_vkh, arbiter_vkh],
      outputs: [],
    }
  deposit_escrow.spend(
    arbiter_vkh,
    Some(datum),
    ResolveDispute { to_landlord: True },
    mock_output_reference(0),
    tx,
  )
}

test fail_resolve_dispute_to_the_wrong_address() fail {
  let datum = disputed_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [disputed_input()],
      extra_signatories: [landlord_vkh, arbiter_vkh],
      outputs: [payout_output(datum.tenant, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(
    arbiter_vkh,
    Some(datum),
    ResolveDispute { to_landlord: True },
    mock_output_reference(0),
    tx,
  )
}

test fail_resolve_dispute_with_an_unrelated_signature() fail {
  let datum = disputed_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [disputed_input()],
      extra_signatories: [landlord_vkh, stranger_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(
    arbiter_vkh,
    Some(datum),
    ResolveDispute { to_landlord: True },
    mock_output_reference(0),
    tx,
  )
}

/// The arbiter cannot double-count: a deployment whose arbiter is the
/// landlord still has only one distinct party.
test fail_resolve_dispute_with_the_arbiter_as_the_landlord() fail {
  let datum = disputed_datum()
  let tx =
    Transaction {
      ..placeholder,
      inputs: [disputed_input()],
      extra_signatories: [landlord_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount, mock_output_reference(0))],
    }
  deposit_escrow.spend(
    landlord_vkh,
    Some(datum),
    ResolveDispute { to_landlord: True },
    mock_output_reference(0),
    tx,
  )
}
