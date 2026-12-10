//// Periodic-payment schedule datum and redeemer types for RentChain.
////
//// This module is the stable contract consumed by the payment spending
//// validator (ticket B2.2) and by the off-chain builders and state reader
//// (tickets C2.1/C2.2). Changing these types is a breaking change to that
//// contract.
////
//// Version: 1 (ticket B2.1 — initial definition).

use cardano/address.{Address}

/// Longest validity window a payment may carry. Bounds how far `paid_at` can
/// be back- or post-dated relative to execution.
pub const max_window_ms = 600_000

/// Identifier of the native asset used to pay rent.
///
/// Lovelace is represented by the empty policy id and the empty asset name,
/// matching the ledger convention. A stablecoin or any other native asset is
/// represented by its own policy id and asset name.
pub type AssetId {
  policy_id: ByteArray,
  asset_name: ByteArray,
}

/// One recorded payment.
///
/// Records are append-only: the spending validator preserves the existing
/// prefix of the history, so a record that has been written can never be
/// altered or removed. Together with the `due` date in force when the payment
/// landed, this makes each entry a self-contained, verifiable receipt.
pub type Payment {
  /// Zero-based schedule index this record pays for.
  index: Int,
  /// Due date that was in force when the payment landed, POSIX ms.
  due: Int,
  /// Earliest possible execution time of the payment transaction, POSIX ms.
  paid_at: Int,
  /// Amount of the schedule asset paid, in the asset's smallest unit.
  amount: Int,
}

/// On-chain datum for a single lease's periodic-payment schedule.
///
/// One `PaymentDatum` is attached to the thread-token-tagged UTxO locked at
/// the payment validator's script address for the lifetime of the schedule,
/// and is updated (via a new output carrying the next state) by every
/// transaction that spends it.
pub type PaymentDatum {
  /// Tenant address. Every payment must spend a UTxO owned by this key.
  tenant: Address,
  /// Landlord address. Receives the rent on every registered payment.
  landlord: Address,
  /// Asset paid each period.
  asset: AssetId,
  /// Amount of `asset` due each period, in the asset's smallest unit.
  amount: Int,
  /// Period length in milliseconds.
  period: Int,
  /// Due date of the next unpaid period, POSIX ms.
  next_due: Int,
  /// Append-only payment history.
  payments: List<Payment>,
  /// Whether the schedule is currently flagged as overdue.
  arrears: Bool,
}

/// Redeemer for the periodic-payment spending validator.
pub type PaymentRedeemer {
  /// Register one payment: pay `amount` of `asset` to `landlord`, append a
  /// receipt to the history, advance `next_due` by `period`, and clear
  /// `arrears`. `paid_at` is the payment timestamp and must fall inside the
  /// transaction's validity range. Rejected before the current period opens.
  RegisterPayment { paid_at: Int }
  /// Flag the schedule as overdue once the transaction is provably past
  /// `next_due`. Does not move funds or change the schedule dates.
  CheckArrears
  /// Placeholder for the shared dispute flow (ticket B3). The payment
  /// validator rejects it; it exists to keep the redeemer vocabulary stable.
  StartDispute
}
