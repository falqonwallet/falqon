// Creates the relayer-owned address lookup table for Falcon-authorized FALQ/SOL swaps (fixed route accounts).
// Usage: set -a; . ./.dev.vars; set +a; node scripts/create-swap-alt.ts [--go]
import { AddressLookupTableProgram, ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { SWAP_FIXED_ACCOUNTS } from "../packages/sdk/swap.ts";

const rpc = process.env.FALQON_RELAY_RPC ?? "";
const relayer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.FALQON_RELAYER_SECRET ?? "[]")));
const c = new Connection(rpc, "confirmed");
if (await c.getGenesisHash() !== "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") throw new Error("Not mainnet.");
// The Core BPF lookup-table program on mainnet only accepts a very recent slot (finalized/confirmed are rejected).
const slot = (await c.getSlot("processed")) - 1;
const [create, address] = AddressLookupTableProgram.createLookupTable({ authority: relayer.publicKey, payer: relayer.publicKey, recentSlot: slot });
const extend = AddressLookupTableProgram.extendLookupTable({
  lookupTable: address, authority: relayer.publicKey, payer: relayer.publicKey, addresses: SWAP_FIXED_ACCOUNTS.map((a) => new PublicKey(a)),
});
const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }), create, extend);
tx.feePayer = relayer.publicKey;
tx.recentBlockhash = (await c.getLatestBlockhash("processed")).blockhash;
tx.sign(relayer);
const sim = await c.simulateTransaction(tx);
console.log("relayer", relayer.publicKey.toBase58(), "| table", address.toBase58(), "| accounts", SWAP_FIXED_ACCOUNTS.length, "| sim", JSON.stringify(sim.value.err));
if (!process.argv.includes("--go") || sim.value.err) process.exit(sim.value.err ? 1 : 0);
const sig = await c.sendRawTransaction(tx.serialize());
await c.confirmTransaction(sig, "confirmed");
console.log("created", address.toBase58(), "tx", sig);
process.exit(0);
