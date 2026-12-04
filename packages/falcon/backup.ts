import { PUBLIC_BYTES, SECRET_BYTES, type FalconKeys } from "./index.ts";

export type WalletSecrets = FalconKeys & { feeSeed: Uint8Array<ArrayBuffer> };
export type Backup = { version: 1; salt: string; iv: string; ciphertext: string };

const ITERATIONS = 600_000;
const AAD = new TextEncoder().encode("Falqon backup v1 | PBKDF2-SHA256 600000 | AES-256-GCM");
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const WS_SIZE = PUBLIC_BYTES + SECRET_BYTES + 32;

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes));
}

function decode(value: unknown, length: number) {
  if (typeof value !== "string" || value.length !== Math.ceil(length / 3) * 4 || !BASE64.test(value)) {
    throw new Error("Invalid backup encoding.");
  }
  const bytes = Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  if (bytes.length !== length || encode(bytes) !== value) throw new Error("Invalid backup encoding.");
  return bytes;
}

function parse(input: string) {
  if (input.length > 4096) throw new Error("Backup is too large.");
  const object = JSON.parse(input);
  if (!object || object.version !== 1) throw new Error("Unsupported backup version.");
  return {
    salt: decode(object.salt, 16),
    iv: decode(object.iv, 12),
    ciphertext: decode(object.ciphertext, WS_SIZE + 16),
  };
}

async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (password.length > 1024) throw new Error("Password is too long.");
  const bytes = new TextEncoder().encode(password);
  try {
    const material = await crypto.subtle.importKey("raw", bytes, "PBKDF2", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", iterations: ITERATIONS, salt },
      material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  } finally { bytes.fill(0); }
}

export async function encryptBackup(keys: WalletSecrets, password: string): Promise<string> {
  if (password.length < 12) throw new Error("Use a password with at least 12 characters.");
  if (keys.publicKey.length !== PUBLIC_BYTES || keys.secretKey.length !== SECRET_BYTES || keys.feeSeed.length !== 32) {
    throw new Error("Invalid wallet key lengths.");
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = new Uint8Array(WS_SIZE);
  payload.set(keys.publicKey);
  payload.set(keys.secretKey, PUBLIC_BYTES);
  payload.set(keys.feeSeed, PUBLIC_BYTES + SECRET_BYTES);
  try {
    const key = await derive(password, salt);
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD }, key, payload));
    return JSON.stringify({ version: 1, salt: encode(salt), iv: encode(iv), ciphertext: encode(encrypted) } satisfies Backup);
  } finally { payload.fill(0); }
}

export async function decryptBackup(backup: string, password: string): Promise<WalletSecrets> {
  const { salt, iv, ciphertext } = parse(backup);
  const key = await derive(password, salt);
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: AAD }, key, ciphertext));
  } catch {
    throw new Error("Incorrect password or damaged backup.");
  }
  try {
    return {
      publicKey: bytes.slice(0, PUBLIC_BYTES),
      secretKey: bytes.slice(PUBLIC_BYTES, PUBLIC_BYTES + SECRET_BYTES),
      feeSeed: bytes.slice(-32),
    };
  } finally { bytes.fill(0); }
}

export async function walletStorage(write?: string) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("falqon-wallet", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("encrypted");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Close other Falqon tabs to access wallet storage."));
  });
  try {
    return await new Promise<string | undefined>((resolve, reject) => {
      const transaction = db.transaction("encrypted", write === undefined ? "readonly" : "readwrite");
      const store = transaction.objectStore("encrypted");
      const request = write === undefined ? store.get("wallet") : store.put(write, "wallet");
      transaction.oncomplete = () => resolve(write === undefined ? request.result as string | undefined : write);
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally { db.close(); }
}
