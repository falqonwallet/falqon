export type FalconKeys = { publicKey: Uint8Array<ArrayBuffer>; secretKey: Uint8Array<ArrayBuffer> };
export const PUBLIC_BYTES = 897;
export const SECRET_BYTES = 1281;
export const WIRE_SIGNATURE_BYTES = 666;

type FalconModule = {
  memory: WebAssembly.Memory;
  _initialize: () => void;
  falqon_public: () => number;
  falqon_secret: () => number;
  falqon_message: () => number;
  falqon_signature: () => number;
  falqon_keygen: () => number;
  falqon_sign: (length: number) => number;
  falqon_verify: (length: number, size: number) => number;
  falqon_clear: () => void;
};

export async function falconFromBytes(bytes: ArrayBuffer) {
  let core: FalconModule;
  const { instance } = await WebAssembly.instantiate(bytes, {
    env: { fill_random: (pointer: number, length: number) => {
      crypto.getRandomValues(new Uint8Array(core.memory.buffer, pointer, length));
    } },
    wasi_snapshot_preview1: { proc_exit: () => { throw new Error("Falcon WASM exited unexpectedly."); } },
  });
  core = instance.exports as unknown as FalconModule;
  core._initialize();
  const memory = (offset: number, length: number) => new Uint8Array(core.memory.buffer, offset, length);
  return {
    generate(): FalconKeys {
      try {
        if (core.falqon_keygen() !== 0) throw new Error("Falcon key generation failed.");
        return {
          publicKey: memory(core.falqon_public(), PUBLIC_BYTES).slice(),
          secretKey: memory(core.falqon_secret(), SECRET_BYTES).slice(),
        };
      } finally { core.falqon_clear(); }
    },
    sign(message: Uint8Array, key: Uint8Array) {
      if (message.length > 256 || key.length !== SECRET_BYTES) throw new Error("Invalid signing inputs.");
      try {
        memory(core.falqon_secret(), SECRET_BYTES).set(key);
        memory(core.falqon_message(), message.length).set(message);
        const length = core.falqon_sign(message.length);
        if (length < 41 || length > WIRE_SIGNATURE_BYTES) throw new Error("Falcon signing failed.");
        return memory(core.falqon_signature(), length).slice();
      } finally { core.falqon_clear(); }
    },
    verify(message: Uint8Array, signature: Uint8Array, key: Uint8Array) {
      if (message.length > 256 || signature.length < 41 || signature.length > WIRE_SIGNATURE_BYTES || key.length !== PUBLIC_BYTES) return false;
      try {
        memory(core.falqon_public(), PUBLIC_BYTES).set(key);
        memory(core.falqon_message(), message.length).set(message);
        memory(core.falqon_signature(), signature.length).set(signature);
        return core.falqon_verify(message.length, signature.length) === 0;
      } finally { core.falqon_clear(); }
    },
  };
}

export async function loadFalcon() {
  const response = await fetch("/crypto/falcon-512.wasm", { redirect: "error" });
  if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "application/wasm") {
    throw new Error("The local Falcon WASM build is unavailable.");
  }
  return falconFromBytes(await response.arrayBuffer());
}

export function padSignature(signature: Uint8Array) {
  if (signature[0] !== 0x39 || signature.length < 41 || signature.length > WIRE_SIGNATURE_BYTES) {
    throw new Error("Expected a compressed Falcon-512 signature.");
  }
  const bytes = new Uint8Array(WIRE_SIGNATURE_BYTES);
  bytes.set(signature);
  return bytes;
}
