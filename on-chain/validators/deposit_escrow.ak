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
//// - `StartDispute`: always rejected. Its resolution logic belongs to the
////   shared dispute ticket (B3) and is explicitly out of scope here; this
////   validator only needs to not let it through as a no-op escape hatch.
////
//// Both `ReleaseToLandlord` and `RefundToTenant` additionally require
//// `datum.state == Active`: a deposit already `Released`/`Refunded` has
//// nothing left to pay out, and resolving `InDispute` back to a terminal
//// state is B3's responsibility, not this ticket's.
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
use aiken/interval
use cardano/address.{Address, VerificationKey}
use cardano/assets
use cardano/transaction.{NoDatum, Output, OutputReference, Transaction, placeholder}
use escrow.{
  Active, Deposit, EscrowDatum, EscrowRedeemer, RefundToTenant,
  ReleaseToLandlord, StartDispute,
}
use helpers.{mock_output_reference}

validator deposit_escrow {
  spend(
    datum: Option<EscrowDatum>,
    redeemer: EscrowRedeemer,
    _own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(escrow_datum) = datum
    when redeemer is {
      ReleaseToLandlord -> validate_release(escrow_datum, self)
      RefundToTenant -> validate_refund(escrow_datum, self)
      // Never a valid way to spend an existing escrow UTxO — see module
      // doc comment, "Why `Deposit` is not a spend check".
      Deposit -> False
      // Placeholder: dispute resolution is shared ticket B3's scope.
      // Reject rather than silently letting disputes through unresolved.
      StartDispute -> False
    }
  }

  else(_) {
    fail
  }
}

/// `ReleaseToLandlord`: the deposit is still `Active`, and both parties
/// have signed (the only chain-enforceable form of "the agreed condition
/// is met" without a damages oracle), and the landlord is actually paid at
/// least the escrowed amount.
fn validate_release(datum: EscrowDatum, self: Transaction) -> Bool {
  and {
    datum.state == Active,
    signed_by(self, datum.landlord),
    signed_by(self, datum.tenant),
    paid_to(self.outputs, datum.landlord) >= datum.deposit_amount,
  }
}

/// `RefundToTenant`: the deposit is still `Active`, the tenant is actually
/// paid at least the escrowed amount, and either the lease has run its
/// course (validity range entirely after `deadline`, tenant signs alone) or
/// both parties agree to an earlier refund (both sign, regardless of time).
fn validate_refund(datum: EscrowDatum, self: Transaction) -> Bool {
  let lease_ended = interval.is_entirely_after(self.validity_range, datum.deadline)
  let both_signed = signed_by(self, datum.tenant) && signed_by(self, datum.landlord)
  and {
    datum.state == Active,
    signed_by(self, datum.tenant),
    lease_ended || both_signed,
    paid_to(self.outputs, datum.tenant) >= datum.deposit_amount,
  }
}

/// Whether `party` is among the transaction's required signers. A
/// script-controlled address can never satisfy this: landlord/tenant are
/// expected to be key-based addresses for this MVP, and there is no
/// signature to check for a script credential.
fn signed_by(self: Transaction, party: Address) -> Bool {
  when party.payment_credential is {
    VerificationKey(vkh) -> list.has(self.extra_signatories, vkh)
    _ -> False
  }
}

/// Total lovelace paid to `party` across every output of the transaction
/// (summed, not just the first match, so a payout split across several
/// outputs to the same party still counts).
fn paid_to(outputs: List<Output>, party: Address) -> Int {
  outputs
    |> list.filter(fn(output) { output.address == party })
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

fn payout_output(party: Address, lovelace: Int) -> Output {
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
      outputs: [payout_output(datum.landlord, datum.deposit_amount)],
    }
  deposit_escrow.spend(Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

// --- rejection: ReleaseToLandlord missing the tenant's signature ---

test fail_release_to_landlord_without_tenant_signature() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount)],
    }
  deposit_escrow.spend(Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

// --- happy path: RefundToTenant after the lease deadline, tenant alone ---

test success_refund_to_tenant_after_deadline() {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [tenant_vkh],
      outputs: [payout_output(datum.tenant, datum.deposit_amount)],
      validity_range: interval.after(datum.deadline + 1),
    }
  deposit_escrow.spend(Some(datum), RefundToTenant, mock_output_reference(0), tx)
}

// --- happy path: RefundToTenant before the deadline, both parties agree ---

test success_refund_to_tenant_early_with_both_signatures() {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [tenant_vkh, landlord_vkh],
      outputs: [payout_output(datum.tenant, datum.deposit_amount)],
      validity_range: interval.before(datum.deadline - 1),
    }
  deposit_escrow.spend(Some(datum), RefundToTenant, mock_output_reference(0), tx)
}

// --- rejection: RefundToTenant before the deadline, tenant alone (no landlord
// consent and the lease hasn't ended) ---

test fail_refund_to_tenant_early_without_landlord_signature() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [tenant_vkh],
      outputs: [payout_output(datum.tenant, datum.deposit_amount)],
      validity_range: interval.before(datum.deadline - 1),
    }
  deposit_escrow.spend(Some(datum), RefundToTenant, mock_output_reference(0), tx)
}

// --- rejection: payout short-changes the recipient ---

test fail_release_to_landlord_with_insufficient_payout() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh, tenant_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount - 1)],
    }
  deposit_escrow.spend(Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

// --- rejection: a non-Active escrow has nothing left to release ---

test fail_release_to_landlord_when_already_released() fail {
  let datum = EscrowDatum { ..test_datum(), state: escrow.Released }
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [landlord_vkh, tenant_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount)],
    }
  deposit_escrow.spend(Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

// --- rejection: StartDispute is a placeholder, not an escape hatch ---

test fail_start_dispute_is_rejected() fail {
  let datum = test_datum()
  deposit_escrow.spend(Some(datum), StartDispute, mock_output_reference(0), placeholder)
}

// --- rejection: Deposit is never a valid redeemer to spend an existing UTxO ---

test fail_deposit_is_never_a_valid_spend() fail {
  let datum = test_datum()
  deposit_escrow.spend(Some(datum), Deposit, mock_output_reference(0), placeholder)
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
      outputs: [payout_output(datum.tenant, datum.deposit_amount)],
      validity_range: interval.after(datum.deadline + 1),
    }
  deposit_escrow.spend(Some(datum), RefundToTenant, mock_output_reference(0), tx)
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
      outputs: [payout_output(datum.tenant, datum.deposit_amount - 1)],
      validity_range: interval.after(datum.deadline + 1),
    }
  deposit_escrow.spend(Some(datum), RefundToTenant, mock_output_reference(0), tx)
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
      outputs: [payout_output(datum.tenant, datum.deposit_amount)],
      validity_range: interval.after(datum.deadline + 1),
    }
  deposit_escrow.spend(Some(datum), RefundToTenant, mock_output_reference(0), tx)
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
      outputs: [payout_output(datum.tenant, datum.deposit_amount)],
    }
  deposit_escrow.spend(Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}

// --- gap (B1.3 audit): same as above, for RefundToTenant — full amount
// paid to the landlord instead of the tenant. ---

test fail_refund_to_tenant_paid_to_wrong_address() fail {
  let datum = test_datum()
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [tenant_vkh],
      outputs: [payout_output(datum.landlord, datum.deposit_amount)],
      validity_range: interval.after(datum.deadline + 1),
    }
  deposit_escrow.spend(Some(datum), RefundToTenant, mock_output_reference(0), tx)
}

// --- gap (B1.3 audit): a missing output altogether (as opposed to an
// insufficient or misdirected one) — e.g. a transaction that burns through
// signers and validity range correctly but produces no payout output at
// all. ---

test fail_release_to_landlord_with_no_outputs() fail {
  let datum = test_datum()
  let tx =
    Transaction { ..placeholder, extra_signatories: [landlord_vkh, tenant_vkh] }
  deposit_escrow.spend(Some(datum), ReleaseToLandlord, mock_output_reference(0), tx)
}
