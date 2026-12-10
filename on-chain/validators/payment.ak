// Periodic-payment schedule minting policy and spending validator.
//
// Creating a schedule mints a unique schedule token and locks the initial
// `PaymentDatum` at the `payment` script address. Each payment pays the
// landlord, appends an immutable receipt to the datum, and recreates the state
// UTxO. See `spec/payment.md` for the protocol and invariants.

use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/interval
use cardano/address.{Address, Credential}
use cardano/assets.{Assets, PolicyId, zero}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, ValidityRange,
}
use payment_types.{
  AssetId, CheckArrears, Payment, PaymentDatum, PaymentRedeemer, RegisterPayment,
  StartDispute, max_window_ms,
}
use payment_helpers.{
  datum_after_payment, mint_tx, mint_tx_without_state, new_datum, other_ref,
  output_to, rent_output, script_address, state_input, state_input_with_value,
  state_output, state_output_at, state_ref, state_value_with_extra, tenant,
  tenant_input, tenant_vkh, thread_name, thread_policy, time_at, time_between, tx,
}

// --------------------------- MINT POLICY --------------------------------------

/// One-shot minting policy: parameterised by the token name and a specific
/// UTxO that must be spent when minting. Spending that UTxO can only happen
/// once, which guarantees one schedule per seed.
validator payment_schedule(thread_name: ByteArray, seed_utxo: OutputReference) {
  mint(_rdmr: Data, policy_id: PolicyId, tx: Transaction) {
    let Transaction { inputs, outputs, mint, .. } = tx
    expect [Pair(asset_name, amount)] =
      mint |> assets.tokens(policy_id) |> dict.to_pairs()
    expect Some(_input) =
      list.find(inputs, fn(input) { input.output_reference == seed_utxo })
    // The mint must create exactly one state UTxO with a sane initial datum;
    // otherwise the schedule is born unusable and the token is stranded.
    let state_outputs =
      list.filter(outputs, fn(output) {
        assets.quantity_of(output.value, policy_id, thread_name) == 1
      })
    expect [state_output] = state_outputs
    expect InlineDatum(raw_datum) = state_output.datum
    expect datum: PaymentDatum = raw_datum
    and {
      amount == 1,
      asset_name == thread_name,
      datum.amount > 0,
      datum.period > 0,
      datum.payments == [],
      datum.arrears == False,
      is_pubkey_address(datum.tenant),
    }
  }

  else(_) {
    fail
  }
}

// ------------------------ PAYMENT (SPEND) VALIDATOR ---------------------------

/// Spending validator guarding a lease's payment schedule.
validator payment(thread_policy: PolicyId, thread_name: ByteArray) {
  spend(
    datum_opt: Option<Data>,
    redeemer: Data,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    let Transaction { inputs, outputs, validity_range, .. } = tx

    // The spent UTxO must be the schedule's thread-token-tagged state UTxO.
    expect Some(own_input) =
      list.find(inputs, fn(input) { input.output_reference == own_ref })
    expect assets.quantity_of(own_input.output.value, thread_policy, thread_name) == 1

    // The next state output must carry the token and stay at the same script
    // address, so a payment cannot strand or relocate the schedule.
    let state_outputs =
      list.filter(outputs, fn(output) {
        assets.quantity_of(output.value, thread_policy, thread_name) == 1
      })
    expect [state_output] = state_outputs
    expect state_output.address == own_input.output.address
    // Nothing may leave the state UTxO. `CheckArrears` is permissionless, so
    // without this anyone could strip its ADA or any tokens sent to it.
    expect value_covers(own_input.output.value, state_output.value)

    expect Some(raw_datum) = datum_opt
    expect datum: PaymentDatum = raw_datum

    expect rdmr: PaymentRedeemer = redeemer
    when rdmr is {
      RegisterPayment { paid_at } -> {
        expect Credential.VerificationKey(tenant_vkh) =
          datum.tenant.payment_credential
        let record =
          Payment {
            index: list.length(datum.payments),
            due: datum.next_due,
            paid_at,
            amount: datum.amount,
          }
        let expected =
          PaymentDatum {
            ..datum,
            next_due: datum.next_due + datum.period,
            payments: list.concat(datum.payments, [record]),
            arrears: False,
          }
        expect InlineDatum(new_raw) = state_output.datum
        expect new_datum: PaymentDatum = new_raw
        and {
          is_within(validity_range, paid_at),
          is_narrow(validity_range, max_window_ms),
          paid_at >= datum.next_due - datum.period,
          tenant_owns_input(inputs, tenant_vkh),
          paid_to_landlord(outputs, datum, own_ref) == datum.amount,
          new_datum == expected,
        }
      }
      CheckArrears -> {
        expect interval.Finite(lower) = validity_range.lower_bound.bound_type
        let earliest =
          if validity_range.lower_bound.is_inclusive {
            lower
          } else {
            lower + 1
          }
        let expected = PaymentDatum { ..datum, arrears: True }
        expect InlineDatum(new_raw) = state_output.datum
        expect new_datum: PaymentDatum = new_raw
        and { earliest > datum.next_due, new_datum == expected }
      }
      StartDispute -> fail
    }
  }

  else(_) {
    fail
  }
}

/// Whether some input is locked by the tenant's key. Spending such an input
/// requires the tenant's signature in the ledger, and unlike checking
/// `extra_signatories` this is visible to the local evaluator at build time.
fn tenant_owns_input(inputs: List<Input>, tenant_vkh: VerificationKeyHash) -> Bool {
  list.any(inputs, fn(input) {
    when input.output.address.payment_credential is {
      Credential.VerificationKey(vkh) -> vkh == tenant_vkh
      _ -> False
    }
  })
}

/// Whether `point` falls inside a finite validity range.
fn is_within(validity_range: ValidityRange, point: Int) -> Bool {
  let lower_ok =
    when validity_range.lower_bound.bound_type is {
      interval.Finite(lower) ->
        if validity_range.lower_bound.is_inclusive {
          lower <= point
        } else {
          lower < point
        }
      _ -> False
    }
  let upper_ok =
    when validity_range.upper_bound.bound_type is {
      interval.Finite(upper) ->
        if validity_range.upper_bound.is_inclusive {
          point <= upper
        } else {
          point < upper
        }
      _ -> False
    }
  lower_ok && upper_ok
}

/// Whether the interval is finite and no wider than `max_width`.
fn is_narrow(validity_range: ValidityRange, max_width: Int) -> Bool {
  when validity_range.lower_bound.bound_type is {
    interval.Finite(lower) ->
      when validity_range.upper_bound.bound_type is {
        interval.Finite(upper) -> upper - lower <= max_width
        _ -> False
      }
    _ -> False
  }
}

/// Whether every asset (lovelace included) in `input_value` is present in
/// `output_value` with at least the same quantity.
fn value_covers(input_value: Assets, output_value: Assets) -> Bool {
  input_value
    |> assets.flatten()
    |> list.all(fn(asset) {
      let (policy_id, asset_name, quantity) = asset
      assets.quantity_of(output_value, policy_id, asset_name) >= quantity
    })
}

/// Whether an address is locked by a public key (payable tenant).
fn is_pubkey_address(address: Address) -> Bool {
  when address.payment_credential is {
    Credential.VerificationKey(_) -> True
    _ -> False
  }
}

/// Total amount of the schedule asset paid to the landlord by outputs tagged
/// with this schedule's own reference. The tag scopes the payment to one
/// schedule: without it, one rent output could satisfy two schedules with the
/// same landlord, asset and amount.
fn paid_to_landlord(
  outputs: List<Output>,
  datum: PaymentDatum,
  own_ref: OutputReference,
) -> Int {
  let tag: Data = own_ref
  outputs
    |> list.filter(fn(output) {
      output.address == datum.landlord && output.datum == InlineDatum(tag)
    })
    |> list.foldl(0, fn(output, total) {
      total + assets.quantity_of(
        output.value,
        datum.asset.policy_id,
        datum.asset.asset_name,
      )
    })
}

// --------------------------------- TESTS --------------------------------------

test success_mint_with_seed() {
  let seed = state_ref()
  payment_schedule.mint(
    thread_name,
    seed,
    "",
    thread_policy,
    mint_tx(seed, thread_policy, 1, new_datum()),
  )
}

test fail_mint_without_seed() fail {
  payment_schedule.mint(
    thread_name,
    state_ref(),
    "",
    thread_policy,
    mint_tx(other_ref(), thread_policy, 1, new_datum()),
  )
}

test fail_mint_with_wrong_amount() fail {
  let seed = state_ref()
  payment_schedule.mint(
    thread_name,
    seed,
    "",
    thread_policy,
    mint_tx(seed, thread_policy, 2, new_datum()),
  )
}

test success_register_payment() {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(next), rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test success_register_late_payment() {
  let datum = new_datum()
  let paid_at = datum.next_due + 86_400_000
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(next), rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test success_register_clears_arrears() {
  let base = new_datum()
  let datum = PaymentDatum { ..base, arrears: True }
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(next), rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test fail_register_wrong_amount() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(next), rent_output(datum.asset, datum.amount - 1)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test fail_register_without_tenant_input() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [state_input(datum)],
      [state_output(next), rent_output(datum.asset, datum.amount)],
      [],
      time_at(paid_at),
    ),
  )
}

test fail_register_too_early() fail {
  let datum = new_datum()
  let paid_at = datum.next_due - datum.period - 1
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(next), rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test fail_register_tampered_history() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let tampered =
    PaymentDatum {
      ..datum,
      next_due: datum.next_due + datum.period,
      payments: datum.payments,
    }
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(tampered), rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test fail_register_wrong_landlord() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(next), output_to(tenant(), datum.asset, datum.amount)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test fail_register_wrong_asset() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let other_asset =
    AssetId {
      policy_id: #"66666666666666666666666666666666666666666666666666666666",
      asset_name: "OTHER",
    }
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(next), rent_output(other_asset, datum.amount)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test fail_register_without_state_output() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test fail_register_state_output_wrong_address() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output_at(tenant(), next), rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test fail_register_input_without_token() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input_with_value(zero, datum)],
      [state_output(next), rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test success_check_arrears_after_due() {
  let datum = new_datum()
  let paid_at = datum.next_due + 1
  let next = PaymentDatum { ..datum, arrears: True }
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    CheckArrears,
    state_ref(),
    tx([tenant_input(), state_input(datum)], [state_output(next)], [], time_at(paid_at)),
  )
}

test fail_check_arrears_before_due() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = PaymentDatum { ..datum, arrears: True }
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    CheckArrears,
    state_ref(),
    tx([tenant_input(), state_input(datum)], [state_output(next)], [], time_at(paid_at)),
  )
}

test fail_start_dispute() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    StartDispute,
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(next), rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

// ---------------------- CREATION (MINT) GUARDS --------------------------------

test fail_mint_zero_amount() fail {
  let seed = state_ref()
  let base = new_datum()
  let datum = PaymentDatum { ..base, amount: 0 }
  payment_schedule.mint(
    thread_name,
    seed,
    "",
    thread_policy,
    mint_tx(seed, thread_policy, 1, datum),
  )
}

test fail_mint_zero_period() fail {
  let seed = state_ref()
  let base = new_datum()
  let datum = PaymentDatum { ..base, period: 0 }
  payment_schedule.mint(
    thread_name,
    seed,
    "",
    thread_policy,
    mint_tx(seed, thread_policy, 1, datum),
  )
}

test fail_mint_script_tenant() fail {
  let seed = state_ref()
  let base = new_datum()
  let datum = PaymentDatum { ..base, tenant: script_address() }
  payment_schedule.mint(
    thread_name,
    seed,
    "",
    thread_policy,
    mint_tx(seed, thread_policy, 1, datum),
  )
}

test fail_mint_nonempty_history() fail {
  let seed = state_ref()
  let base = new_datum()
  let datum =
    PaymentDatum {
      ..base,
      payments: [Payment { index: 0, due: 1, paid_at: 1, amount: 1 }],
    }
  payment_schedule.mint(
    thread_name,
    seed,
    "",
    thread_policy,
    mint_tx(seed, thread_policy, 1, datum),
  )
}

test fail_mint_arrears_true() fail {
  let seed = state_ref()
  let base = new_datum()
  let datum = PaymentDatum { ..base, arrears: True }
  payment_schedule.mint(
    thread_name,
    seed,
    "",
    thread_policy,
    mint_tx(seed, thread_policy, 1, datum),
  )
}

test fail_mint_without_state_output() fail {
  let seed = state_ref()
  payment_schedule.mint(
    thread_name,
    seed,
    "",
    thread_policy,
    mint_tx_without_state(seed, thread_policy),
  )
}

// ---------------------- PAYMENT BOUNDARY / HISTORY ----------------------------

test fail_register_paid_at_outside_validity() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(next), rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      time_at(datum.next_due + 10_000),
    ),
  )
}

test fail_register_wide_validity() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(next), rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      time_between(datum.next_due - 20 * 60_000, datum.next_due + 20 * 60_000),
    ),
  )
}

test success_register_one_period_early() {
  let datum = new_datum()
  let paid_at = datum.next_due - datum.period
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(next), rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test success_register_second_payment() {
  let base = new_datum()
  let first_paid = base.next_due
  let with_first = datum_after_payment(base, first_paid)
  let second_paid = with_first.next_due
  let with_second = datum_after_payment(with_first, second_paid)
  let raw: Data = with_first
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at: second_paid },
    state_ref(),
    tx(
      [tenant_input(), state_input(with_first)],
      [state_output(with_second), rent_output(with_first.asset, with_first.amount)],
      [tenant_vkh],
      time_at(second_paid),
    ),
  )
}

test fail_register_truncates_history() fail {
  let base = new_datum()
  let first_paid = base.next_due
  let with_first = datum_after_payment(base, first_paid)
  let second_paid = with_first.next_due
  let new_record =
    Payment {
      index: 1,
      due: with_first.next_due,
      paid_at: second_paid,
      amount: with_first.amount,
    }
  let bad =
    PaymentDatum {
      ..with_first,
      next_due: with_first.next_due + with_first.period,
      payments: [new_record],
      arrears: False,
    }
  let raw: Data = with_first
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at: second_paid },
    state_ref(),
    tx(
      [tenant_input(), state_input(with_first)],
      [state_output(bad), rent_output(with_first.asset, with_first.amount)],
      [tenant_vkh],
      time_at(second_paid),
    ),
  )
}

test fail_register_edits_past_receipt() fail {
  let base = new_datum()
  let first_paid = base.next_due
  let with_first = datum_after_payment(base, first_paid)
  let second_paid = with_first.next_due
  let edited =
    Payment {
      index: 0,
      due: with_first.next_due,
      paid_at: first_paid + 1,
      amount: with_first.amount,
    }
  let new_record =
    Payment {
      index: 1,
      due: with_first.next_due,
      paid_at: second_paid,
      amount: with_first.amount,
    }
  let bad =
    PaymentDatum {
      ..with_first,
      next_due: with_first.next_due + with_first.period,
      payments: [edited, new_record],
      arrears: False,
    }
  let raw: Data = with_first
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at: second_paid },
    state_ref(),
    tx(
      [tenant_input(), state_input(with_first)],
      [state_output(bad), rent_output(with_first.asset, with_first.amount)],
      [tenant_vkh],
      time_at(second_paid),
    ),
  )
}

test fail_register_tenant_signer_without_tenant_input() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [state_input(datum)],
      [state_output(next), rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test fail_register_overpay() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(next), rent_output(datum.asset, datum.amount + 1)],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test fail_register_two_state_outputs() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [
        state_output(next),
        state_output(next),
        rent_output(datum.asset, datum.amount),
      ],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

test success_register_split_rent() {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let half = datum.amount / 2
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [
        state_output(next),
        rent_output(datum.asset, half),
        rent_output(datum.asset, datum.amount - half),
      ],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}

// ---------------------- STATE VALUE / ARREARS ---------------------------------

test fail_check_arrears_drops_asset() fail {
  let datum = new_datum()
  let paid_at = datum.next_due + 1
  let next = PaymentDatum { ..datum, arrears: True }
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    CheckArrears,
    state_ref(),
    tx(
      [state_input_with_value(state_value_with_extra(), datum)],
      [state_output(next)],
      [],
      time_at(paid_at),
    ),
  )
}

test success_check_arrears_without_tenant_input() {
  let datum = new_datum()
  let paid_at = datum.next_due + 1
  let next = PaymentDatum { ..datum, arrears: True }
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    CheckArrears,
    state_ref(),
    tx([state_input(datum)], [state_output(next)], [], time_at(paid_at)),
  )
}

// ===================== STAGING INTEGRATION AUDIT (test/staging-integration-audit) =====================
//
// Edge-case sweep (see the escrow side of this audit, in
// `validators/deposit_escrow.ak`, for the matching sweep over there — this
// section covers the same categories of untested boundary where they apply
// to this validator instead).

// --- tenant and landlord are the same key ----------------------------------
//
// `deposit_escrow.ak`'s `is_valid_initial_deposit` rejects `landlord ==
// tenant` (off-chain-only, see that module). `payment_schedule.mint` has no
// equivalent check anywhere — `datum.tenant`/`datum.landlord` are never
// compared to each other, only `datum.tenant` is checked to be a pubkey
// address. A schedule minted with `tenant == landlord` is accepted today.
// This mirrors the off-chain asymmetry: `escrow.ts`'s `assertValidInitialDeposit`
// checks `landlordAddress !== tenantAddress` before building a create-deposit
// transaction; `payment.ts`'s `validateTerms` has no equivalent check before
// building a create-schedule transaction.
test identical_tenant_and_landlord_mint_succeeds() {
  let seed = state_ref()
  let base = new_datum()
  let datum = PaymentDatum { ..base, landlord: tenant() }
  payment_schedule.mint(
    thread_name,
    seed,
    "",
    thread_policy,
    mint_tx(seed, thread_policy, 1, datum),
  )
}

// --- validity-range width exactly at the max_window_ms boundary ------------
//
// `fail_register_wide_validity` only exercises a width far over the limit
// (40 minutes vs. a 10-minute `max_window_ms`). Neither the exact boundary
// (`upper - lower == max_window_ms`, which `is_narrow`'s `<=` should accept)
// nor one millisecond past it had a test.

test success_register_validity_exactly_at_max_window() {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(next), rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      // Width is exactly `max_window_ms` (10 minutes), paid_at sits at the
      // lower edge: `is_narrow` uses `<=`, so this is the widest window that
      // should still be accepted.
      time_between(paid_at, paid_at + max_window_ms),
    ),
  )
}

test fail_register_validity_one_ms_over_max_window() fail {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [state_output(next), rent_output(datum.asset, datum.amount)],
      [tenant_vkh],
      // One millisecond past the boundary — should now be rejected.
      time_between(paid_at, paid_at + max_window_ms + 1),
    ),
  )
}

// --- an extra, unrelated output alongside the tagged rent payout -----------
//
// Sanity check (expected to pass, and does): `paid_to_landlord` only sums
// outputs addressed to `datum.landlord` AND tagged with this schedule's own
// reference, so an extra output to some third, unrelated address does not
// block an otherwise-valid payment.

test success_register_payment_with_extra_unrelated_output() {
  let datum = new_datum()
  let paid_at = datum.next_due
  let next = datum_after_payment(datum, paid_at)
  let raw: Data = datum
  let bystander =
    address.from_verification_key(
      #"99999999999999999999999999999999999999999999999999999999",
    )
  let lovelace = AssetId { policy_id: "", asset_name: "" }
  payment.spend(
    thread_policy,
    thread_name,
    Some(raw),
    RegisterPayment { paid_at },
    state_ref(),
    tx(
      [tenant_input(), state_input(datum)],
      [
        state_output(next),
        rent_output(datum.asset, datum.amount),
        output_to(bystander, lovelace, 1_000_000),
      ],
      [tenant_vkh],
      time_at(paid_at),
    ),
  )
}
// ===================== END STAGING INTEGRATION AUDIT =====================


