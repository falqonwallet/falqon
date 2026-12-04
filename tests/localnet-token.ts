// Integration test for Falcon-authorized SPL token transfers (Token-2022 and classic Token).
// Run against a validator with the program deployed, like tests/localnet.ts:
//   set -a; eval "$(bash scripts/local-env.sh)"; set +a; node tests/localnet-token.ts
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { falconFromBytes } from "../packages/falcon/index.ts";
import {
  associatedTokenAddress, createAssociatedTokenIx, initializeIx, openChain, prepareTransaction, readVault, submitTransaction,
  TOKEN_2022_PROGRAM, TOKEN_PROGRAM, tokenIntent, withdrawalIntent, withdrawIx, withdrawTokenIx,
} from "../packages/sdk/client.ts";

const rpc = process.env.FALQON_TEST_RPC || "http://127.0.0.1:8899";
const base = new Connection(rpc, "confirmed");
const program = process.env.VITE_FALQON_PROGRAM_ID;
const domain = process.env.VITE_FALQON_DEPLOYMENT_DOMAIN;
if (!program || !domain) throw new Error("Load the generated local validator configuration.");

const payer = Keypair.generate();
const payerSeed = payer.secretKey.slice(0, 32);
if (process.env.FALQON_TEST_FUNDER) {
  const funder = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(process.env.FALQON_TEST_FUNDER, "utf8"))));
  const block = await base.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: funder.publicKey, ...block }).add(SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: payer.publicKey, lamports: 200_000_000 }));
  tx.sign(funder);
  await base.confirmTransaction({ signature: await base.sendRawTransaction(tx.serialize()), ...block }, "confirmed");
  funder.secretKey.fill(0);
} else {
  const funding = await base.requestAirdrop(payer.publicKey, 2_000_000_000);
  await base.confirmTransaction({ signature: funding, ...(await base.getLatestBlockhash()) }, "confirmed");
}

const wasm = Uint8Array.from(await readFile("public/crypto/falcon-512.wasm"));
const falcon = await falconFromBytes(wasm.buffer);
const keys = falcon.generate();
const chain = await openChain({ rpc, genesis: await base.getGenesisHash(), program, domain }, keys.publicKey);

async function sendRaw(instructions: TransactionInstruction[], signers: Keypair[] = []) {
  const block = await base.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer.publicKey, ...block }).add(...instructions);
  tx.sign(payer, ...signers);
  const signature = await base.sendRawTransaction(tx.serialize());
  const result = await base.confirmTransaction({ signature, ...block }, "confirmed");
  assert.ok(!result.value.err, JSON.stringify(result.value.err));
  return { signature, bytes: tx.serialize().length };
}
const send = async (ix: TransactionInstruction) => {
  const prepared = await prepareTransaction(chain, payer.publicKey, ix);
  const result = await submitTransaction(chain, prepared, payerSeed, () => {});
  const tx = await base.getTransaction(result.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  assert.ok(tx?.meta && !tx.meta.err);
  console.log({ bytes: result.bytes, compute: tx.meta.computeUnitsConsumed });
};
const reject = async (instruction: TransactionInstruction, expected: string) => {
  const prepared = await prepareTransaction(chain, payer.publicKey, instruction);
  const simulation = await base.simulateTransaction(Transaction.from(prepared.transaction.serialize({ requireAllSignatures: false, verifySignatures: false })));
  assert.ok(simulation.value.err, `expected failure: ${expected}`);
  assert.match(JSON.stringify(simulation.value.err), new RegExp(expected));
};
const tokenBalance = async (account: PublicKey) => BigInt((await base.getTokenAccountBalance(account)).value.amount);

async function makeMint(tokenProgram: PublicKey, decimals: number) {
  const mint = Keypair.generate();
  const rent = await base.getMinimumBalanceForRentExemption(82);
  const init = Buffer.concat([Buffer.from([20, decimals]), payer.publicKey.toBuffer(), Buffer.from([0])]); // InitializeMint2, no freeze authority
  await sendRaw([
    SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: mint.publicKey, lamports: rent, space: 82, programId: tokenProgram }),
    new TransactionInstruction({ programId: tokenProgram, keys: [{ pubkey: mint.publicKey, isSigner: false, isWritable: true }], data: init }),
  ], [mint]);
  return mint.publicKey;
}
const mintTo = (tokenProgram: PublicKey, mint: PublicKey, destination: PublicKey, amount: bigint) => {
  const data = Buffer.alloc(9); data[0] = 7; data.writeBigUInt64LE(amount, 1);
  return new TransactionInstruction({ programId: tokenProgram, keys: [
    { pubkey: mint, isSigner: false, isWritable: true }, { pubkey: destination, isSigner: false, isWritable: true },
    { pubkey: payer.publicKey, isSigner: true, isWritable: false },
  ], data });
};

try {
  // Vault: prefund rent + fee budget, then initialize.
  await sendRaw([SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: chain.vault, lamports: 50_000_000 })]);
  await send(initializeIx(chain, payer.publicKey, keys.publicKey));

  for (const [label, tokenProgram] of [["Token-2022", TOKEN_2022_PROGRAM], ["Token", TOKEN_PROGRAM]] as const) {
    const mint = await makeMint(tokenProgram, 6);
    const recipient = Keypair.generate().publicKey;
    const vaultAta = associatedTokenAddress(chain.vault, mint, tokenProgram);
    const recipientAta = associatedTokenAddress(recipient, mint, tokenProgram);
    // Anyone can create the vault's token account (off-curve owner) and deposit to it, as a sender's wallet would.
    await sendRaw([
      createAssociatedTokenIx(payer.publicKey, chain.vault, mint, tokenProgram),
      createAssociatedTokenIx(payer.publicKey, recipient, mint, tokenProgram),
      mintTo(tokenProgram, mint, vaultAta, 5_000_000n),
    ]);
    assert.equal(await tokenBalance(vaultAta), 5_000_000n);

    const vault = await readVault(chain);
    assert.ok(vault);
    const request = { amount: 1_250_000n, nonce: vault.nonce, expires: BigInt(await base.getSlot()) + 300n, reimbursement: 10_000n };
    const intent = tokenIntent(chain, recipient, mint, tokenProgram, request);
    const proof = falcon.sign(intent, keys.secretKey);
    const ix = (overrides: Partial<typeof request> = {}, signature = proof, to = recipient, m = mint) =>
      withdrawTokenIx(chain, to, m, tokenProgram, { ...request, ...overrides }, signature, payer.publicKey);

    // Rejections: altered amount, other mint, replayed SOL signature, wrong key, missing reimbursement, non-ATA destination.
    await reject(ix({ amount: request.amount + 1n }), '"Custom":2');
    const otherMint = await makeMint(tokenProgram, 6);
    await sendRaw([createAssociatedTokenIx(payer.publicKey, chain.vault, otherMint, tokenProgram), createAssociatedTokenIx(payer.publicKey, recipient, otherMint, tokenProgram)]);
    await reject(ix({}, proof, recipient, otherMint), '"Custom":2');
    const solProof = falcon.sign(withdrawalIntent(chain, recipient, request, vault.version), keys.secretKey);
    await reject(ix({}, solProof), '"Custom":2');
    await reject(ix({}, falcon.sign(intent, falcon.generate().secretKey)), '"Custom":2');
    await assert.rejects(async () => withdrawTokenIx(chain, recipient, mint, tokenProgram, { ...request, reimbursement: 0n }, proof, payer.publicKey));
    const stranger = Keypair.generate().publicKey;
    await reject(ix({}, proof, stranger), "InvalidAccountData");
    // The fee payer cannot move the vault's tokens with the token program directly.
    const theft = Buffer.alloc(10); theft[0] = 12; theft.writeBigUInt64LE(1n, 1); theft[9] = 6;
    await reject(new TransactionInstruction({ programId: tokenProgram, keys: [
      { pubkey: vaultAta, isSigner: false, isWritable: true }, { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: recipientAta, isSigner: false, isWritable: true }, { pubkey: payer.publicKey, isSigner: true, isWritable: false },
    ], data: theft }), "Custom|OwnerMismatch|InvalidAccountData");
    // A SOL withdrawal may not use the larger token reimbursement cap.
    const greedy = { amount: 1n, nonce: vault.nonce, expires: request.expires, reimbursement: 200_000n };
    await reject(withdrawIx(chain, recipient, greedy, falcon.sign(withdrawalIntent(chain, recipient, greedy, vault.version), keys.secretKey), payer.publicKey), "InvalidInstructionData");

    // Success: exact token and lamport movements, nonce advance.
    const lamportsBefore = await base.getBalance(chain.vault);
    await send(ix());
    assert.equal(await tokenBalance(vaultAta), 3_750_000n);
    assert.equal(await tokenBalance(recipientAta), 1_250_000n);
    assert.equal(await base.getBalance(chain.vault), lamportsBefore - 10_000);
    assert.equal((await readVault(chain))?.nonce, vault.nonce + 1n);
    await reject(ix(), '"Custom":1');
    console.log(`${label}: token transfer verified`);
  }
  console.log("ALL TOKEN CHECKS PASSED");
} finally {
  keys.secretKey.fill(0);
  payerSeed.fill(0);
}
process.exit(0);
