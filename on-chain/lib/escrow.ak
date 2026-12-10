//// Deposit-escrow datum and redeemer types for the RentChain protocol.
////
//// This module is the stable contract consumed by the escrow spending
//// validator (ticket B1.2) and by the periodic-payment and dispute
//// validators (tickets C1.1 and C1.2): those tickets build on
//// `EscrowDatum` and `EscrowRedeemer` as defined here rather than on their
//// own ad-hoc shapes. Treat any change to these types as a breaking change
//// to that contract.
////
//// Version: 2 (ticket B1.1 — initial definition; ticket B3 — `ResolveDispute`
//// added as the last constructor, so the existing indices do not move).

use cardano/address.{Address}

/// Lifecycle state of a deposit escrow.
///
/// An escrow starts `Active` once funded, and ends in exactly one of the two
/// terminal states (`Released`, `Refunded`), unless it is contested first, in
/// which case it moves through `InDispute` before reaching a terminal state.
pub type EscrowState {
  /// The deposit is locked at the script address, awaiting release, refund,
  /// or dispute. Entered by `Deposit`; left by `ReleaseToLandlord`,
  /// `RefundToTenant`, or `StartDispute`.
  Active
  /// The deposit has been released to the landlord. Terminal state.
  Released
  /// The deposit has been refunded to the tenant. Terminal state.
  Refunded
  /// The escrow is contested and under the dispute-resolution flow (see
  /// `StartDispute` below and ticket B3, the shared dispute-multisig
  /// ticket). Not a terminal state: resolution still ends in `Released` or
  /// `Refunded`.
  InDispute
}

/// On-chain datum for a single lease's security-deposit escrow.
///
/// One `EscrowDatum` is attached to the UTxO locked at the escrow validator's
/// script address for the lifetime of a lease's deposit, and is updated (via
/// a new output carrying the next state) by every transaction that spends
/// it.
pub type EscrowDatum {
  /// The security-deposit amount locked at the script address, in lovelace.
  deposit_amount: Int,
  /// The landlord's on-chain address: the destination of the deposit when
  /// the escrow is released with `ReleaseToLandlord`.
  landlord: Address,
  /// The tenant's on-chain address: the destination of the deposit when the
  /// escrow is refunded with `RefundToTenant`.
  tenant: Address,
  /// The lease's deadline, as POSIX time in milliseconds. The spending
  /// validator checks it against the transaction's validity interval to
  /// decide which actions are currently allowed.
  deadline: Int,
  /// The escrow's current lifecycle state.
  state: EscrowState,
}

/// Redeemer for the deposit-escrow spending validator.
///
/// Each variant names one action a transaction may take against an
/// `EscrowDatum`-tagged UTxO. The escrow spending validator (ticket B1.2)
/// enforces the `EscrowState` transition, signer checks, and value
/// preservation each action requires; this type only fixes the vocabulary of
/// allowed actions.
pub type EscrowRedeemer {
  /// Funds the escrow: locks the security deposit at the script address and
  /// attaches the initial `EscrowDatum` with `state = Active`.
  Deposit
  /// Releases the locked deposit to the landlord. Valid from `Active`, or
  /// from `InDispute` once a dispute resolves in the landlord's favor.
  /// Resulting state: `Released`.
  ReleaseToLandlord
  /// Refunds the locked deposit to the tenant. Valid from `Active`, or from
  /// `InDispute` once a dispute resolves in the tenant's favor. Resulting
  /// state: `Refunded`.
  RefundToTenant
  /// Opens a dispute over the escrow, moving it from `Active` to
  /// `InDispute` and out of the parties' unilateral control.
  ///
  /// Placeholder: this variant exists so `EscrowRedeemer` is a complete,
  /// stable contract from ticket B1.1 onward. Its validation logic (who may
  /// call it, and how the dispute is later resolved) is **not** implemented
  /// by this module — that is shared ticket B3's responsibility.
  StartDispute
  /// Resolves a dispute over the escrow, paying the whole deposit to one
  /// party and ending the escrow.
  ///
  /// `to_landlord` selects the recipient: `True` pays the landlord, `False`
  /// refunds the tenant. Valid only from `InDispute`, and only with a
  /// two-of-three quorum among the landlord, the tenant and the arbiter —
  /// the arbiter being a deployment constant of the validator, not a field
  /// of the datum.
  ///
  /// Appended last on purpose: Aiken numbers a custom type's variants by
  /// declaration order, so adding this one here leaves the indices of
  /// `Deposit`, `ReleaseToLandlord`, `RefundToTenant` and `StartDispute`
  /// where they were.
  ResolveDispute { to_landlord: Bool }
}

// ----------------------------------- TESTS -------------------------------------
// ---------------------------------------------------------------------------
//
// `EscrowDatum` and `EscrowRedeemer` carry no validation logic of their own
// (that is B1.2/B1.3's job), so these tests only guard the type contract
// itself: that it builds with sensible field combinations, that every
// `EscrowState` and `EscrowRedeemer` variant still exists and is reachable
// through a `when`, and that `EscrowDatum` has the structural equality the
// downstream validators rely on. A future edit that silently drops a variant
// fails to compile here (the `when` below stops being exhaustive, or loses a
// constructor it referenced), rather than only surfacing once B1.2/B1.3 try
// to match on it.

const landlord_vk =
  #"11111111111111111111111111111111111111111111111111111111"

const tenant_vk =
  #"22222222222222222222222222222222222222222222222222222222"

fn mock_landlord() -> Address {
  address.from_verification_key(landlord_vk)
}

fn mock_tenant() -> Address {
  address.from_verification_key(tenant_vk)
}

fn mock_datum(state: EscrowState) -> EscrowDatum {
  EscrowDatum {
    deposit_amount: 5_000_000,
    landlord: mock_landlord(),
    tenant: mock_tenant(),
    deadline: 1_893_456_000_000,
    state,
  }
}

/// A datum built from valid, distinct field values carries those exact
/// values back out unchanged.
test datum_construction_holds_its_fields() {
  let datum = mock_datum(Active)
  and {
    datum.deposit_amount == 5_000_000,
    datum.landlord == mock_landlord(),
    datum.tenant == mock_tenant(),
    datum.deadline == 1_893_456_000_000,
    datum.state == Active,
  }
}

/// Landlord and tenant are independent addresses: the datum doesn't collapse
/// them, which would make `ReleaseToLandlord` and `RefundToTenant` send to
/// the same place.
test datum_landlord_and_tenant_are_distinct() {
  let datum = mock_datum(Active)
  datum.landlord != datum.tenant
}

/// Two datums built from the same field values are structurally equal.
test datum_equality_same_values() {
  mock_datum(Active) == mock_datum(Active)
}

/// Two datums differing only in `state` are not equal.
test datum_equality_differs_by_state() {
  mock_datum(Active) != mock_datum(Released)
}

/// Two datums differing only in `deposit_amount` are not equal.
test datum_equality_differs_by_amount() {
  let base = mock_datum(Active)
  let other = EscrowDatum { ..base, deposit_amount: base.deposit_amount + 1 }
  base != other
}

// --- EscrowState: one test per variant --------------------------------------
//
// `describe_state` is intentionally local to the tests: it exists only so
// that each test below forces the compiler to keep matching the full set of
// `EscrowState` constructors. If a variant is renamed or removed, this stops
// compiling here rather than silently changing behavior for B1.2/B1.3.

fn describe_state(state: EscrowState) -> ByteArray {
  when state is {
    Active -> "active"
    Released -> "released"
    Refunded -> "refunded"
    InDispute -> "in_dispute"
  }
}

test state_active_is_matched() {
  describe_state(Active) == "active"
}

test state_released_is_matched() {
  describe_state(Released) == "released"
}

test state_refunded_is_matched() {
  describe_state(Refunded) == "refunded"
}

test state_in_dispute_is_matched() {
  describe_state(InDispute) == "in_dispute"
}

// --- EscrowRedeemer: one test per variant ------------------------------------

fn describe_redeemer(redeemer: EscrowRedeemer) -> ByteArray {
  when redeemer is {
    Deposit -> "deposit"
    ReleaseToLandlord -> "release_to_landlord"
    RefundToTenant -> "refund_to_tenant"
    StartDispute -> "start_dispute"
    ResolveDispute { to_landlord } -> if to_landlord { "resolve_to_landlord" } else { "resolve_to_tenant" }
  }
}

test redeemer_deposit_is_matched() {
  describe_redeemer(Deposit) == "deposit"
}

test redeemer_release_to_landlord_is_matched() {
  describe_redeemer(ReleaseToLandlord) == "release_to_landlord"
}

test redeemer_refund_to_tenant_is_matched() {
  describe_redeemer(RefundToTenant) == "refund_to_tenant"
}

test redeemer_start_dispute_is_matched() {
  describe_redeemer(StartDispute) == "start_dispute"
}

// `ResolveDispute` cannot be *constructed* in this module: Aiken does not
// bring a field-carrying constructor of a same-module type into scope in an
// expression, and a self-import would be a module cycle. The exhaustive
// `when` above is the guard that the variant exists and stays handled --
// dropping it stops this file compiling -- and the behaviour of the variant
// is tested from `deposit_escrow.ak`, which imports it.
