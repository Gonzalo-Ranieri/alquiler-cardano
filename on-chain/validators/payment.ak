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
use cardano/address.{Credential}
use cardano/assets.{PolicyId, zero}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, ValidityRange,
}
use payment_types.{
  AssetId, CheckArrears, Payment, PaymentDatum, PaymentRedeemer, RegisterPayment,
  StartDispute,
}
use payment_helpers.{
  datum_after_payment, mint_tx, new_datum, other_ref, output_to, rent_output,
  state_input, state_input_with_value, state_output, state_output_at, state_ref,
  tenant, tenant_input, tenant_vkh, thread_name, thread_policy, time_at, tx,
}

// --------------------------- MINT POLICY --------------------------------------

/// One-shot minting policy: parameterised by the token name and a specific
/// UTxO that must be spent when minting. Spending that UTxO can only happen
/// once, which guarantees one schedule per seed.
validator payment_schedule(thread_name: ByteArray, seed_utxo: OutputReference) {
  mint(_rdmr: Data, policy_id: PolicyId, tx: Transaction) {
    let Transaction { inputs, mint, .. } = tx
    expect [Pair(asset_name, amount)] =
      mint |> assets.tokens(policy_id) |> dict.to_pairs()
    expect Some(_input) =
      list.find(inputs, fn(input) { input.output_reference == seed_utxo })
    amount == 1 && asset_name == thread_name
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
          paid_at >= datum.next_due - datum.period,
          tenant_owns_input(inputs, tenant_vkh),
          paid_to_landlord(outputs, datum) == datum.amount,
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

/// Total amount of the schedule asset paid to the landlord by `outputs`.
fn paid_to_landlord(outputs: List<Output>, datum: PaymentDatum) -> Int {
  outputs
    |> list.filter(fn(output) { output.address == datum.landlord })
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
    mint_tx(seed, thread_policy, 1),
  )
}

test fail_mint_without_seed() fail {
  payment_schedule.mint(
    thread_name,
    state_ref(),
    "",
    thread_policy,
    mint_tx(other_ref(), thread_policy, 1),
  )
}

test fail_mint_with_wrong_amount() fail {
  let seed = state_ref()
  payment_schedule.mint(
    thread_name,
    seed,
    "",
    thread_policy,
    mint_tx(seed, thread_policy, 2),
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


