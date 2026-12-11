import { YaciProvider } from "@meshsdk/core";

// --- Devnet funding -------------------------------------------------------
//
// The documented, project-standard way to fund a throwaway test wallet is
// Yaci DevKit's admin faucet (`provider.addressTopup` — see
// `../../devnet/README.md`, "Funding test wallets"). Some local Yaci DevKit
// installs hit a known devkit bug where the admin faucet's own internal
// transaction builder fails to parse the node's current protocol parameters
// (unrelated to this project's on-/off-chain code — see the devkit's
// `FirstRunPlutusV3CostModelUpdate`/`LocalProtocolParamSupplier`) and every
// `addressTopup` call fails outright.
//
// The faucet is also simply busy under load: it builds one transaction per
// top-up, and a second top-up issued while the first is still unconfirmed
// comes back as HTTP 500 "Topup failed". The integration suite funds a dozen
// wallets back to back, so the raw call fails often enough to redden a whole
// `just test` run — with nothing wrong with the code under test.
//
// `fundAddress` therefore tries the documented faucet path first and waits for
// the funds to actually land, and only falls back — to a direct transfer from
// Yaci DevKit's own fixed devnet genesis account #0 — if the faucet doesn't
// deliver within a few seconds. Account #0 is the same test-only account every
// `yaci-devkit up` seeds with 10,000 ADA and prints to its own startup log (see
// "Address #0" in that output); it carries no real funds and is not a secret.
//
// This module is test support: it is excluded from the published build (see
// `tsconfig.json`) because it reaches for Node-only packages.

const GENESIS_ACCOUNT_0_EXTENDED_SKEY_BECH32 =
  "ed25519e_sk1sqr5ymxr5377q2tww7qzj8wdf9uwsx530p6txpfktvdsjvh2t3dk3q27c7gkel6anmfy4a2g6txy0f4mquwmj3pppvy3046006ulussa20jpu";
const GENESIS_ACCOUNT_0_ADDRESS =
  "addr_test1qryvgass5dsrf2kxl3vgfz76uhp83kv5lagzcp29tcana68ca5aqa6swlq6llfamln09tal7n5kvt4275ckwedpt4v7q48uhex";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Poll `fn` until `ok(result)` or we run out of tries. */
export async function poll<T>(
  fn: () => Promise<T>,
  ok: (v: T) => boolean,
  tries = 60,
  ms = 1000,
): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for the devnet to reach the expected state");
}

/** Send `lovelace` to `toAddress` straight from the devnet's genesis account #0. */
async function fundFromGenesisAccount(
  provider: YaciProvider,
  toAddress: string,
  lovelace: bigint,
): Promise<void> {
  const { MeshTxBuilder } = await import("@meshsdk/core");
  const { addVKeyWitnessSetToTransaction, vkeyWitnessSetFor, VkeyWitness, Transaction, Crypto } =
    await import("@meshsdk/core-cst");
  const { Ed25519PrivateKey } = await import("@cardano-sdk/crypto");
  const { bech32 } = await import("bech32");

  await Crypto.ready();
  const decoded = bech32.decode(GENESIS_ACCOUNT_0_EXTENDED_SKEY_BECH32, 1000);
  const signer = Ed25519PrivateKey.fromExtendedBytes(Buffer.from(bech32.fromWords(decoded.words)));
  const pubKeyHex = signer.toPublic().hex();

  const utxos = await provider.fetchAddressUTxOs(GENESIS_ACCOUNT_0_ADDRESS);
  const txBuilder = new MeshTxBuilder({ fetcher: provider, submitter: provider });
  const unsignedTx = await txBuilder
    .txOut(toAddress, [{ unit: "lovelace", quantity: lovelace.toString() }])
    .changeAddress(GENESIS_ACCOUNT_0_ADDRESS)
    .selectUtxosFrom(utxos)
    .complete();

  const txHash = Transaction.fromCbor(unsignedTx).getId();
  const witness = new VkeyWitness(pubKeyHex, signer.sign(txHash).hex());
  const signedTx = addVKeyWitnessSetToTransaction(
    unsignedTx,
    vkeyWitnessSetFor(unsignedTx, [witness]),
  );
  await provider.submitTx(signedTx);
}

/**
 * Fund a throwaway test wallet with `ada` ADA (Yaci's topup unit). Tries the
 * admin faucet first; falls back to a direct genesis-account transfer only if
 * the faucet doesn't actually deliver a new UTxO within a few seconds.
 */
export async function fundAddress(
  provider: YaciProvider,
  address: string,
  ada: string,
): Promise<void> {
  const before = (await provider.fetchAddressUTxOs(address)).length;
  await provider.addressTopup(address, ada).catch(() => undefined);
  try {
    await poll(() => provider.fetchAddressUTxOs(address), (utxos) => utxos.length > before, 5, 1000);
    return;
  } catch {
    // Faucet didn't deliver — fall back to the genesis account.
  }
  await fundFromGenesisAccount(provider, address, BigInt(Math.round(Number(ada) * 1_000_000)));
  await poll(() => provider.fetchAddressUTxOs(address), (utxos) => utxos.length > before);
}
