// Generates a throwaway preprod/preview wallet (BIP-39 mnemonic) entirely
// offline — no network call, no provider, no account with anyone. Prints the
// mnemonic, the testnet address and the 28-byte payment key hash.
//
// Usage: node scripts/gen-wallet.mjs [role-label]
//
// NEVER commit the printed mnemonic. Use the printed `paymentKeyHash` for
// anything that needs to go in source control (e.g. the deployment's
// `ARBITER_KEY_HASH`) — the mnemonic itself stays in a local, gitignored
// `.env`/`.env.local` (or a password manager) only.
import { MeshWallet, generateMnemonic, resolvePaymentKeyHash } from "@meshsdk/core";

const role = process.argv[2] ?? "wallet";

const mnemonic = generateMnemonic();
const wallet = new MeshWallet({
  networkId: 0, // preview/preprod/every devnet share network id 0; mainnet is 1
  key: { type: "mnemonic", words: mnemonic.split(" ") },
});
const address = await wallet.getChangeAddress();
const paymentKeyHash = resolvePaymentKeyHash(address);

console.log(`# ${role}`);
console.log(`MNEMONIC (keep local, never commit): ${mnemonic}`);
console.log(`ADDRESS (preprod/preview):           ${address}`);
console.log(`PAYMENT KEY HASH (28 bytes hex):      ${paymentKeyHash}`);
console.log("");
console.log("Fund this address from the Cardano preprod faucet before using it:");
console.log("  https://docs.cardano.org/cardano-testnets/tools/faucet");
