//// Deposit-escrow datum and redeemer types for the RentChain protocol.
////
//// This module is the stable contract consumed by the escrow spending
//// validator (ticket B1.2) and by the periodic-payment and dispute
//// validators (tickets C1.1 and C1.2): those tickets build on
//// `EscrowDatum` and `EscrowRedeemer` as defined here rather than on their
//// own ad-hoc shapes. Treat any change to these types as a breaking change
//// to that contract.
////
//// Version: 1 (ticket B1.1 — initial definition).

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
}
