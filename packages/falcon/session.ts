import { PUBLIC_BYTES, SECRET_BYTES } from "./index.ts";
import type { WalletSecrets } from "./backup.ts";

// "Stay unlocked" session, so a page refresh does not ask for the password again.
//
// After a password unlock, the wallet secrets are re-encrypted (AES-256-GCM) under a fresh, NON-EXTRACTABLE Web Crypto
// key and kept in IndexedDB together with that key object and an expiry. Page scripts can use the key to decrypt but
// can never read its raw bytes. The session is bound to the stored wallet (hash of its encrypted envelope), expires
// after the chosen idle time, and is deleted on "Lock now", on idle timeout and when another wallet replaces it.
//
// Trust model: while a session is live, anyone using this browser profile can open the wallet without the password,
// exactly as with an unlocked tab. The password-encrypted wallet and backups are unchanged.

type Record = { key: CryptoKey; iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer; expires: number; ttl: number; wallet: string };
const SIZE = PUBLIC_BYTES + SECRET_BYTES + 32;
const AAD = new TextEncoder().encode("Falqon session v1 | AES-256-GCM");

async function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("falqon-session", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("session");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function access<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest | void): Promise<T | undefined> {
  const db = await database();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const transaction = db.transaction("session", mode);
      const request = action(transaction.objectStore("session"));
      transaction.oncomplete = () => resolve(request ? request.result as T : undefined);
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

const hash = async (envelope: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(envelope)))].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function saveSession(keys: WalletSecrets, envelope: string, ttl: number) {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = new Uint8Array(SIZE);
  payload.set(keys.publicKey);
  payload.set(keys.secretKey, PUBLIC_BYTES);
  payload.set(keys.feeSeed, PUBLIC_BYTES + SECRET_BYTES);
  try {
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD }, key, payload);
    const record: Record = { key, iv, ciphertext, expires: Date.now() + ttl, ttl, wallet: await hash(envelope) };
    await access("readwrite", (store) => store.put(record, "current"));
  } finally { payload.fill(0); }
}

/** Slide the expiry forward on activity. */
export async function touchSession(ttl: number) {
  const record = await access<Record>("readonly", (store) => store.get("current"));
  if (!record || record.expires < Date.now()) return;
  await access("readwrite", (store) => store.put({ ...record, expires: Date.now() + ttl, ttl }, "current"));
}

export async function clearSession() {
  await access("readwrite", (store) => store.delete("current")).catch(() => {});
}

/** The wallet secrets if a live session exists for this stored wallet; otherwise null (and any stale session is removed). */
export async function openSession(envelope: string): Promise<WalletSecrets | null> {
  const record = await access<Record>("readonly", (store) => store.get("current")).catch(() => undefined);
  if (!record) return null;
  if (record.expires < Date.now() || record.wallet !== await hash(envelope)) { await clearSession(); return null; }
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: record.iv, additionalData: AAD }, record.key, record.ciphertext));
  } catch { await clearSession(); return null; }
  try {
    if (bytes.length !== SIZE) return null;
    return { publicKey: bytes.slice(0, PUBLIC_BYTES), secretKey: bytes.slice(PUBLIC_BYTES, PUBLIC_BYTES + SECRET_BYTES), feeSeed: bytes.slice(-32) };
  } finally { bytes.fill(0); }
}
