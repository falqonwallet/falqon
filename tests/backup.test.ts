import assert from "node:assert/strict";
import test from "node:test";
import { decryptBackup, encryptBackup } from "../packages/falcon/backup.ts";
import { PUBLIC_BYTES, SECRET_BYTES, padSignature } from "../packages/falcon/index.ts";

test("encrypted backup restores, rejects wrong passwords and authenticates ciphertext", async () => {
  const keys = {
    publicKey: crypto.getRandomValues(new Uint8Array(PUBLIC_BYTES)),
    secretKey: crypto.getRandomValues(new Uint8Array(SECRET_BYTES)),
    feeSeed: crypto.getRandomValues(new Uint8Array(32)),
  };
  const password = "falqon purpose-built test password";
  const backup = await encryptBackup(keys, password);
  const second = await encryptBackup(keys, password);
  assert.deepEqual(await decryptBackup(backup, password), keys);
  assert.notEqual(JSON.parse(backup).salt, JSON.parse(second).salt);
  assert.notEqual(JSON.parse(backup).iv, JSON.parse(second).iv);
  await assert.rejects(decryptBackup(backup, "wrong test password"), /Incorrect password/);
  const corrupt = JSON.parse(backup);
  corrupt.ciphertext = (corrupt.ciphertext[0] === "B" ? "C" : "B") + corrupt.ciphertext.slice(1);
  await assert.rejects(decryptBackup(JSON.stringify(corrupt), password), /damaged backup/);
  await assert.rejects(decryptBackup('{"version":2}', password), /Unsupported/);
});

test("Falcon wire helper preserves compressed bytes and zero padding", () => {
  const data = new Uint8Array(650).fill(11);
  data[0] = 0x39;
  const wire = padSignature(data);
  assert.deepEqual(wire.slice(0, 650), data);
  assert.deepEqual(wire.slice(650), new Uint8Array(16));
  data[0] = 0x49;
  assert.throws(() => padSignature(data), /compressed/);
});
