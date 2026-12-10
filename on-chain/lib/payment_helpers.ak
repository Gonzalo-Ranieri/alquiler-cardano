//// Test fixtures for the periodic-payment module.
////
//// Pure constructors only: no validator logic and no wallet/chain access.
//// Keep these DAMP so each test reads like the scenario it describes.

use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/interval.{Interval, between}
use cardano/address.{Address, from_script, from_verification_key}
use cardano/assets.{Assets, PolicyId, from_asset, zero}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use payment_types.{AssetId, Payment, PaymentDatum}

pub const tenant_vkh =
  #"11111111111111111111111111111111111111111111111111111111"

pub const landlord_vkh =
  #"22222222222222222222222222222222222222222222222222222222"

pub const thread_policy =
  #"33333333333333333333333333333333333333333333333333333333"

pub const thread_name = "RentChainSchedule"

pub const rent_policy =
  #"44444444444444444444444444444444444444444444444444444444"

pub const rent_name = "RENT"

/// 30 days, in milliseconds.
pub const period_ms = 2_592_000_000

pub fn tenant() -> Address {
  from_verification_key(tenant_vkh)
}

pub fn landlord() -> Address {
  from_verification_key(landlord_vkh)
}

pub fn script_address() -> Address {
  from_script(#"55555555555555555555555555555555555555555555555555555555")
}

pub fn rent_asset() -> AssetId {
  AssetId { policy_id: rent_policy, asset_name: rent_name }
}

pub fn new_datum() -> PaymentDatum {
  PaymentDatum {
    tenant: tenant(),
    landlord: landlord(),
    asset: rent_asset(),
    amount: 1_000_000,
    period: period_ms,
    next_due: 1_700_000_000_000,
    payments: [],
    arrears: False,
  }
}

pub fn state_value() -> Assets {
  from_asset(thread_policy, thread_name, 1)
}

/// The state value plus an unrelated token, to prove value preservation.
pub fn state_value_with_extra() -> Assets {
  from_asset(thread_policy, thread_name, 1)
    |> assets.add(
      #"77777777777777777777777777777777777777777777777777777777",
      "EXTRA",
      5,
    )
}

pub fn state_ref() -> OutputReference {
  OutputReference {
    transaction_id: #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    output_index: 0,
  }
}

pub fn other_ref() -> OutputReference {
  OutputReference {
    transaction_id: #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    output_index: 1,
  }
}

/// A pubkey input owned by the tenant; spending it is what authorises a
/// payment on-chain.
pub fn tenant_input() -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      output_index: 2,
    },
    output: Output {
      address: tenant(),
      value: zero,
      datum: NoDatum,
      reference_script: None,
    },
  }
}

pub fn state_input(datum: PaymentDatum) -> Input {
  state_input_with_value(state_value(), datum)
}

pub fn state_input_with_value(value: Assets, datum: PaymentDatum) -> Input {
  Input {
    output_reference: state_ref(),
    output: Output {
      address: script_address(),
      value,
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

pub fn state_output(datum: PaymentDatum) -> Output {
  state_output_at(script_address(), datum)
}

pub fn state_output_at(address: Address, datum: PaymentDatum) -> Output {
  Output {
    address,
    value: state_value(),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

pub fn output_to(to: Address, asset: AssetId, amount: Int) -> Output {
  Output {
    address: to,
    value: from_asset(asset.policy_id, asset.asset_name, amount),
    datum: NoDatum,
    reference_script: None,
  }
}

pub fn rent_output(asset: AssetId, amount: Int) -> Output {
  Output {
    address: landlord(),
    value: from_asset(asset.policy_id, asset.asset_name, amount),
    // The rent output is tagged with the schedule's own reference so one
    // payment cannot satisfy two schedules.
    datum: InlineDatum(state_ref()),
    reference_script: None,
  }
}

pub fn tx(
  inputs: List<Input>,
  outputs: List<Output>,
  signers: List<VerificationKeyHash>,
  valid_range: Interval,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs,
    outputs,
    extra_signatories: signers,
    validity_range: valid_range,
  }
}

/// A transaction that spends `seed`, mints `amount` of `thread_name` and
/// locks the initial state UTxO with `datum`.
pub fn mint_tx(
  seed: OutputReference,
  policy_id: PolicyId,
  amount: Int,
  datum: PaymentDatum,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [
      Input {
        output_reference: seed,
        output: Output {
          address: tenant(),
          value: zero,
          datum: NoDatum,
          reference_script: None,
        },
      },
    ],
    outputs: [state_output(datum)],
    mint: from_asset(policy_id, thread_name, amount),
  }
}

/// A transaction that spends `seed` and mints the token but creates no state
/// UTxO, used to prove the mint policy rejects it.
pub fn mint_tx_without_state(seed: OutputReference, policy_id: PolicyId) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [
      Input {
        output_reference: seed,
        output: Output {
          address: tenant(),
          value: zero,
          datum: NoDatum,
          reference_script: None,
        },
      },
    ],
    mint: from_asset(policy_id, thread_name, 1),
  }
}

/// A validity range that starts at `paid_at` and is inclusive on both ends.
pub fn time_at(paid_at: Int) -> Interval {
  between(paid_at, paid_at + 1_000)
}

/// A validity range with explicit bounds, for width tests.
pub fn time_between(lower: Int, upper: Int) -> Interval {
  between(lower, upper)
}

/// The expected datum after one payment for `datum`'s current period.
pub fn datum_after_payment(datum: PaymentDatum, paid_at: Int) -> PaymentDatum {
  PaymentDatum {
    ..datum,
    next_due: datum.next_due + datum.period,
    payments: list.concat(
      datum.payments,
      [
        Payment {
          index: list.length(datum.payments),
          due: datum.next_due,
          paid_at,
          amount: datum.amount,
        },
      ],
    ),
    arrears: False,
  }
}
