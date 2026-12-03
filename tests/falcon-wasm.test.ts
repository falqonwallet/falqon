import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { falconFromBytes, padSignature, PUBLIC_BYTES, SECRET_BYTES, WIRE_SIGNATURE_BYTES } from "../packages/falcon/index.ts";
import { encodeIntent } from "../packages/sdk/protocol.ts";

const wasm = new URL("../public/crypto/falcon-512.wasm", import.meta.url);
const built = existsSync(wasm);

test("Falcon-512 WASM signs and verifies, and rejects tampering", { skip: !built && "run `pnpm build:wasm` first" }, async () => {
  const bytes = readFileSync(wasm);
  const module = new WebAssembly.Module(bytes);
  const imports = WebAssembly.Module.imports(module).map(({ module, name }) => `${module}.${name}`).sort();
  assert.deepEqual(imports, ["env.fill_random", "wasi_snapshot_preview1.proc_exit"], "WASM must import only the CSPRNG and exit hooks");

  const falcon = await falconFromBytes(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const keys = falcon.generate();
  assert.equal(keys.publicKey.length, PUBLIC_BYTES);
  assert.equal(keys.secretKey.length, SECRET_BYTES);
  assert.equal(keys.publicKey[0], 0x09, "Falcon-512 public key header");

  const filled = (value: number) => new Uint8Array(32).fill(value);
  const intent = encodeIntent({ amount: 1_000_000n, nonce: 256n, expires: 777n }, filled(17), filled(34), filled(51), filled(68));
  const signature = falcon.sign(intent, keys.secretKey);
  assert.equal(signature[0], 0x39, "compressed Falcon-512 signature header");
  assert.ok(signature.length <= WIRE_SIGNATURE_BYTES);
  assert.equal(falcon.verify(intent, signature, keys.publicKey), true);

  const padded = padSignature(signature);
  assert.equal(padded.length, WIRE_SIGNATURE_BYTES);
  assert.ok(padded.subarray(signature.length).every((byte) => byte === 0), "padding is zero");

  const changed = intent.slice();
  changed[145] ^= 1; // amount
  assert.equal(falcon.verify(changed, signature, keys.publicKey), false, "altered intent");
  const forged = signature.slice();
  forged[forged.length - 1] ^= 0x40;
  assert.equal(falcon.verify(intent, forged, keys.publicKey), false, "altered signature");
  const other = falcon.generate();
  assert.equal(falcon.verify(intent, signature, other.publicKey), false, "wrong public key");
  assert.notDeepEqual(other.publicKey, keys.publicKey, "keys come from fresh randomness");
});
