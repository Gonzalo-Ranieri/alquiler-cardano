use cardano/address
use cardano/assets
use cardano/assets.{Assets, zero}
use aiken/collection/list
use cardano/transaction.{Input, NoDatum, Output, OutputReference}

pub const test_token_name = "hello world"

pub const test_policy_id =
  #"00000000000000000000000000000000000000000000000000000000"

/// Whether every asset (lovelace included) in `input_value` is present in
/// `output_value` with at least the same quantity.
///
/// Shared by the payment validator (nothing may leave the state UTxO) and the
/// escrow validator (a dispute may not move the deposit out of the escrow).
pub fn value_covers(input_value: Assets, output_value: Assets) -> Bool {
  input_value
  |> assets.flatten()
  |> list.all(fn(asset) {
    let (policy_id, asset_name, quantity) = asset
    assets.quantity_of(output_value, policy_id, asset_name) >= quantity
  })
}

pub fn mock_output_reference(index: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: index,
  }
}

pub fn mock_input(output_reference: OutputReference) -> Input {
  Input {
    output_reference,
    output: Output {
      // A minimal payment address backed by a dummy verification-key hash.
      address: address.from_verification_key(
        #"00000000000000000000000000000000000000000000000000000000",
      ),
      value: zero,
      datum: NoDatum,
      reference_script: None,
    },
  }
}
