import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ComputeBudgetProgram, Keypair, Transaction } from "@solana/web3.js";
import { closeVaultIx, COMPUTE_LIMIT, initializeIx, PACKET_LIMIT, withdrawIx, type Chain } from "../packages/sdk/client.ts";
import { CLOSE_VAULT, decodeVault, encodeIntent, encodeTokenIntent, formatSol, parseSol, VAULT_MAGIC, VAULT_SIZE } from "../packages/sdk/protocol.ts";

const filled = (value: number) => new Uint8Array(32).fill(value);

test("Rust and TypeScript use the same withdrawal intent", () => {
  const wire = encodeIntent({ amount: 1_000_000n, nonce: 256n, expires: 777n }, filled(17), filled(34), filled(51), filled(68));
  assert.equal(Buffer.from(wire).toString("hex"), readFileSync(new URL("./fixtures/withdrawal-v2.hex", import.meta.url), "utf8").trim());
});

test("Rust and TypeScript use the same version 2 close intent", () => {
  const request = { amount: 1_000_000n, nonce: 256n, expires: 777n };
  const address = [filled(17), filled(34), filled(51), filled(68)] as const;
  const wire = encodeIntent(request, ...address, 2, CLOSE_VAULT);
  assert.equal(Buffer.from(wire).toString("hex"), readFileSync(new URL("./fixtures/close-vault-v2.hex", import.meta.url), "utf8").trim());
  assert.notDeepEqual(wire, encodeIntent(request, ...address, 2));
});

test("SOL amount conversion preserves integer base units", () => {
  assert.equal(parseSol("0.000000001"), 1n);
  assert.equal(parseSol("1.000000009"), 1_000_000_009n);
  assert.equal(formatSol(1_000_000_009n), "1.000000009");
  for (const value of ["0", "0.0000000001", "-1", "1e3", "1.", "18446744074"]) {
    assert.throws(() => parseSol(value));
  }
});

test("vault decoder rejects alternate size, key binding or deployment", () => {
  const bytes = new Uint8Array(VAULT_SIZE);
  bytes.set(VAULT_MAGIC);
  bytes.set(filled(2), 16);
  bytes.set(filled(3), 48);
  new DataView(bytes.buffer).setBigUint64(8, 12n, true);
  assert.deepEqual(decodeVault(bytes, filled(2), filled(3)), { nonce: 12n, version: 2 });
  const legacy = bytes.slice();
  legacy.set(new TextEncoder().encode("FALQON01"));
  assert.throws(() => decodeVault(legacy, filled(2), filled(3)), /unknown version/);
  assert.throws(() => decodeVault(bytes.slice(1), filled(2), filled(3)));
  assert.throws(() => decodeVault(bytes, filled(3), filled(3)));
  assert.throws(() => decodeVault(bytes, filled(2), filled(2)));
});

test("signed legacy transaction sizes include all account keys, signature and blockhash", (t) => {
  const payer = Keypair.generate();
  const [program, vault, recipient, blockhash] = Array.from({ length: 4 }, () => Keypair.generate().publicKey);
  const chain = { vault, program } as Chain;
  const key = new Uint8Array(897);
  key[0] = 9;
  const proof = new Uint8Array(666);
  proof[0] = 0x39;
  const initialize = initializeIx(chain, payer.publicKey, key);
  const withdraw = withdrawIx(chain, recipient, { amount: 1n, nonce: 0n, expires: 1n }, proof);
  const close = closeVaultIx(chain, recipient, { amount: 1n, nonce: 0n, expires: 1n }, proof);
  const sizes = [initialize, withdraw, close].map((instruction) => {
    const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: blockhash.toBase58() });
    tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_LIMIT }), instruction);
    tx.sign(payer);
    const size = tx.serialize().length;
    assert.ok(size <= PACKET_LIMIT);
    return size;
  });
  t.diagnostic(`Initialize ${sizes[0]} bytes; withdraw ${sizes[1]} bytes; close ${sizes[2]} bytes`);
  assert.deepEqual(sizes, [1175, 975, 975]);
});

test("Rust and TypeScript use the same token withdrawal intent", () => {
  const filled32 = (value: number) => new Uint8Array(32).fill(value);
  const wire = encodeTokenIntent({ amount: 1_000_000n, nonce: 256n, expires: 777n, reimbursement: 2_049_280n },
    filled32(17), filled32(34), filled32(51), filled32(68), filled32(85), filled32(102));
  assert.equal(wire.length, 242);
  assert.equal(Buffer.from(wire).toString("hex"), readFileSync(new URL("./fixtures/token-withdrawal-v2.hex", import.meta.url), "utf8").trim());
});
