import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Connection, Keypair, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { falconFromBytes } from "../packages/falcon/index.ts";
import {
  closeVaultIx, initializeIx, openChain, prepareTransaction, readVault,
  submitTransaction, vaultIntent, withdrawalIntent, withdrawIx,
} from "../packages/sdk/client.ts";

import { CLOSE_VAULT } from "../packages/sdk/protocol.ts";

// Defaults to the local validator. Set FALQON_TEST_RPC (and FALQON_TEST_FUNDER, a keypair JSON path)
// to run the same suite against a deployed devnet program without relying on the airdrop faucet.
const rpc = process.env.FALQON_TEST_RPC || "http://127.0.0.1:8899";
const base = new Connection(rpc, "confirmed");
const program = process.env.VITE_FALQON_PROGRAM_ID;
const domain = process.env.VITE_FALQON_DEPLOYMENT_DOMAIN;
if (!program || !domain) throw new Error("Load the generated local validator configuration.");

const payer = Keypair.generate();
const payerSeed = payer.secretKey.slice(0, 32);
const funderPath = process.env.FALQON_TEST_FUNDER;
let funding: string;
if (funderPath) {
  const funder = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(funderPath, "utf8"))));
  const { blockhash } = await base.getLatestBlockhash();
  const tx = new Transaction({ feePayer: funder.publicKey, recentBlockhash: blockhash })
    .add(SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: payer.publicKey, lamports: 100_000_000 }));
  tx.sign(funder);
  funding = await base.sendRawTransaction(tx.serialize());
  funder.secretKey.fill(0);
} else {
  funding = await base.requestAirdrop(payer.publicKey, 1_000_000_000);
}
for (let attempt = 0; attempt < 40; attempt++) {
  const { value: [result] } = await base.getSignatureStatuses([funding]);
  if (result?.err) throw new Error("Funding the test payer failed.");
  if (result?.confirmationStatus === "confirmed" || result?.confirmationStatus === "finalized") break;
  if (attempt === 39) throw new Error("Funding the test payer timed out.");
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
const recipient = Keypair.generate().publicKey;
const wasm = Uint8Array.from(await readFile("public/crypto/falcon-512.wasm"));
const falcon = await falconFromBytes(wasm.buffer);
const keys = falcon.generate();
const chain = await openChain({ rpc, genesis: await base.getGenesisHash(), program, domain }, keys.publicKey);
const send = async (ix: TransactionInstruction, budget = true) => {
  const prepared = await prepareTransaction(chain, payer.publicKey, ix, budget);
  const result = await submitTransaction(chain, prepared, payerSeed, () => {});
  const tx = await base.getTransaction(result.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  assert.ok(tx?.meta && !tx.meta.err);
  console.log({ ...result, compute: tx.meta.computeUnitsConsumed, fee: tx.meta.fee });
};

const initialize = initializeIx(chain, payer.publicKey, keys.publicKey);
const rejectSimulation = async (instruction: TransactionInstruction, expected: string) => {
  const prepared = await prepareTransaction(chain, payer.publicKey, instruction);
  const tx = Transaction.from(prepared.transaction.serialize({ requireAllSignatures: false, verifySignatures: false }));
  // Simulate unsigned (sigVerify is off by default). Re-signing forces web3.js to wait for a fresh blockhash and flakes.
  const simulation = await base.simulateTransaction(tx);
  assert.ok(simulation.value.err, "expected simulation to fail");
  assert.match(JSON.stringify(simulation.value.err), new RegExp(expected));
};

try {
  const wrong = initializeIx({ ...chain, vault: recipient }, payer.publicKey, keys.publicKey);
  await rejectSimulation(wrong, "InvalidSeeds|InvalidArgument");
  // Validate initialization after an unrelated transfer has prefunded the PDA.
  await send(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: chain.vault, lamports: 5_000_000 }), false);
  await send(initialize);
  await rejectSimulation(initialize, "InvalidArgument");
  const vaultBefore = await readVault(chain);
  assert.ok(vaultBefore);
  await send(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: chain.vault, lamports: 10_000_000 }), false);
  assert.equal((await readVault(chain))?.balance, vaultBefore.balance + 10_000_000n);
  const request = { amount: 3_000_000n, nonce: vaultBefore.nonce, expires: BigInt(await base.getSlot()) + 300n };
  const intent = withdrawalIntent(chain, recipient, request, vaultBefore.version);
  const proof = falcon.sign(intent, keys.secretKey);
  assert.ok(falcon.verify(intent, proof, keys.publicKey));
  const unrelatedSignature = falcon.sign(intent, falcon.generate().secretKey);
  await rejectSimulation(withdrawIx(chain, recipient, request, unrelatedSignature), '"Custom":2');
  await rejectSimulation(withdrawIx(chain, recipient, { ...request, amount: request.amount + 1n }, proof), '"Custom":2');
  await rejectSimulation(withdrawIx(chain, payer.publicKey, request, proof), '"Custom":2');
  await rejectSimulation(withdrawIx(chain, recipient, { ...request, expires: 0n }, proof), '"Custom":1');
  await rejectSimulation(withdrawIx(chain, recipient, { ...request, nonce: 7n }, proof), '"Custom":1');
  const malformed = proof.slice();
  malformed[malformed.length - 1] ^= 0xff;
  await rejectSimulation(withdrawIx(chain, recipient, request, malformed), '"Custom":2');
  const unauthorized = new TransactionInstruction({
    programId: chain.program,
    keys: initialize.keys,
    data: Buffer.from([3]),
  });
  await rejectSimulation(unauthorized, "InvalidInstructionData");
  // The Ed25519 fee payer cannot move vault lamports without a Falcon signature,
  // neither through the System Program nor by redirecting a signed withdrawal to itself.
  const directTheft = SystemProgram.transfer({ fromPubkey: chain.vault, toPubkey: payer.publicKey, lamports: 1_000_000 });
  directTheft.keys[0].isSigner = false;
  await rejectSimulation(directTheft, "MissingRequiredSignature|InvalidAccountData|ExternalAccountLamportSpend|Custom");
  await rejectSimulation(withdrawIx(chain, payer.publicKey, request, proof), '"Custom":2');
  const recipientBefore = await base.getBalance(recipient);
  const withdrawal = withdrawIx(chain, recipient, request, proof);
  await send(withdrawal);
  assert.equal(await base.getBalance(recipient), recipientBefore + Number(request.amount));
  assert.equal((await readVault(chain))?.balance, vaultBefore.balance + 7_000_000n);
  assert.equal((await readVault(chain))?.nonce, vaultBefore.nonce + 1n);
  await rejectSimulation(withdrawal, '"Custom":1');
  // Relayed withdrawal: the Falcon-signed intent repays the signing fee payer a fixed reimbursement.
  const afterFirst = await readVault(chain);
  assert.ok(afterFirst);
  const paid = { amount: 1_000_000n, nonce: afterFirst.nonce, expires: BigInt(await base.getSlot()) + 300n, reimbursement: 10_000n };
  const paidProof = falcon.sign(withdrawalIntent(chain, recipient, paid, afterFirst.version), keys.secretKey);
  await rejectSimulation(withdrawIx(chain, recipient, { ...paid, reimbursement: 20_000n }, paidProof, payer.publicKey), '"Custom":2');
  await rejectSimulation(withdrawIx(chain, recipient, { ...paid, reimbursement: 0n }, paidProof), '"Custom":2');
  const paidRecipientBefore = await base.getBalance(recipient);
  await send(withdrawIx(chain, recipient, paid, paidProof, payer.publicKey));
  assert.equal(await base.getBalance(recipient), paidRecipientBefore + 1_000_000);
  assert.equal((await readVault(chain))?.balance, afterFirst.balance - 1_010_000n);
  const beforeClose = await readVault(chain);
  assert.ok(beforeClose);
  const closing = { amount: beforeClose.total, nonce: beforeClose.nonce, expires: BigInt(await base.getSlot()) + 300n };
  const closeMessage = vaultIntent(chain, recipient, closing, beforeClose.version, CLOSE_VAULT);
  const closeSignature = falcon.sign(closeMessage, keys.secretKey);
  assert.ok(falcon.verify(closeMessage, closeSignature, keys.publicKey));
  const close = closeVaultIx(chain, recipient, closing, closeSignature);
  await rejectSimulation(closeVaultIx(chain, recipient, closing, unrelatedSignature), '"Custom":2');
  await rejectSimulation(withdrawIx(chain, recipient, { ...closing, amount: beforeClose.balance }, closeSignature), '"Custom":2');
  await send(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: chain.vault, lamports: 1_000_000 }), false);
  const closeRecipientBefore = await base.getBalance(recipient);
  await send(close);
  assert.equal(await base.getBalance(recipient), closeRecipientBefore + Number(beforeClose.total) + 1_000_000);
  assert.equal(await base.getBalance(chain.vault), 0);
  assert.equal(await readVault(chain), null);
  await send(initialize);
  const reopened = await readVault(chain);
  assert.ok(reopened && reopened.nonce > beforeClose.nonce);
  await rejectSimulation(close, '"Custom":1');
  for (let attempt = 0; ; attempt += 1) {
    if (BigInt(await base.getSlot()) > (reopened.nonce >> 24n)) break;
    if (attempt >= 20) throw new Error("Validator did not advance after reinitialization.");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const renewed = { amount: reopened.total, nonce: reopened.nonce, expires: BigInt(await base.getSlot()) + 300n };
  await rejectSimulation(closeVaultIx(chain, recipient, renewed, closeSignature), '"Custom":2');
  console.log("ALL CHECKS PASSED", { rpc: rpc.startsWith("http://127.0.0.1") ? "local" : "remote", program, vault: chain.vault.toBase58() });
} finally {
  keys.secretKey.fill(0);
  payerSeed.fill(0);
}
// web3.js may keep confirmation websockets open against remote RPCs; exit explicitly once every check passed.
process.exit(0);
