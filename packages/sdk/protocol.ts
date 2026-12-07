export const VAULT_SIZE = 1104;
export const LAMPORTS = 1_000_000_000n;
export const MAX_U64 = (1n << 64n) - 1n;
export const VAULT_SEED = new TextEncoder().encode("falqon-v1");
export const VAULT_MAGIC = new TextEncoder().encode("FALQON02");
export const SIGNATURE_SIZE = 666;
export const WITHDRAW_SOL = 1;
export const CLOSE_VAULT = 2;
export const WITHDRAW_TOKEN = 3;
export const MAX_TOKEN_REIMBURSEMENT = 2_500_000n;
export type VaultInstruction = typeof WITHDRAW_SOL | typeof CLOSE_VAULT | typeof WITHDRAW_TOKEN;
export const PROTOCOL_VERSION = 2;
export const DOMAIN_PREFIX = new TextEncoder().encode("FALQON-INTENT\0");
export type VaultVersion = typeof PROTOCOL_VERSION;
export const MAX_REIMBURSEMENT = 100_000n;
/** Lamports a withdrawal repays to the relayer that paid its network fee (signed by Falcon). */
export const RELAY_REIMBURSEMENT = 10_000n;
export type Withdrawal = { amount: bigint; nonce: bigint; expires: bigint; reimbursement?: bigint };

export function equalBytes(left: Uint8Array, right: Uint8Array) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function parseSol(value: string) {
  if (!/^\d{1,20}(\.\d{1,9})?$/.test(value)) throw new Error("Enter SOL with up to nine decimal places.");
  const [whole, fraction = ""] = value.split(".");
  const amount = BigInt(whole) * LAMPORTS + BigInt(fraction.padEnd(9, "0"));
  if (amount === 0n || amount > MAX_U64) throw new Error("Amount is outside the valid SOL range.");
  return amount;
}

export function formatSol(value: bigint) {
  const fraction = (value % LAMPORTS).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction ? `${value / LAMPORTS}.${fraction}` : String(value / LAMPORTS);
}

export function withdrawalFields(request: Withdrawal) {
  const reimbursement = request.reimbursement ?? 0n;
  if (reimbursement > MAX_TOKEN_REIMBURSEMENT) throw new Error("Fee reimbursement exceeds the protocol cap.");
  const result = new Uint8Array(32);
  const view = new DataView(result.buffer);
  [request.amount, request.nonce, request.expires, reimbursement].forEach((value, index) => {
    if (value < 0n || value > MAX_U64) throw new Error("Invalid withdrawal field.");
    view.setBigUint64(index * 8, value, true);
  });
  if (request.amount === 0n) throw new Error("Withdrawal amount must be positive.");
  return result;
}

export function encodeIntent(
  request: Withdrawal, domain: Uint8Array, program: Uint8Array, vault: Uint8Array, recipient: Uint8Array,
  version: VaultVersion = PROTOCOL_VERSION, instruction: VaultInstruction = WITHDRAW_SOL,
) {
  const bytes = new Uint8Array(178);
  bytes.set(new TextEncoder().encode("FALQON-INTENT\0"));
  bytes.set([version, instruction], 14);
  [domain, program, vault, recipient].forEach((value, index) => {
    if (value.length !== 32) throw new Error("Intent addresses and domain must be 32 bytes.");
    bytes.set(value, 16 + index * 32);
  });
  const fields = withdrawalFields(request);
  bytes.set(fields.subarray(0, 24), 145);
  bytes[169] = (request.reimbursement ?? 0n) > 0n ? 1 : 0;
  bytes.set(fields.subarray(24, 32), 170);
  return bytes;
}

export function decodeVault(data: Uint8Array, fingerprint: Uint8Array, domain: Uint8Array) {
  if (data.length !== VAULT_SIZE ||
      !equalBytes(data.subarray(16, 48), fingerprint) || !equalBytes(data.subarray(48, 80), domain)) {
    throw new Error("Vault account does not match this key and deployment.");
  }
  if (!equalBytes(data.subarray(0, 8), VAULT_MAGIC)) throw new Error("Vault account has an unknown version.");
  const version: VaultVersion = PROTOCOL_VERSION;
  const nonce = new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(8, true);
  return { nonce, version };
}

/** Token withdrawal intent: base intent with instruction 3 and asset type 1, then mint and token program (242 bytes). */
export function encodeTokenIntent(
  request: Withdrawal, domain: Uint8Array, program: Uint8Array, vault: Uint8Array, recipient: Uint8Array,
  mint: Uint8Array, tokenProgram: Uint8Array,
) {
  if (mint.length !== 32 || tokenProgram.length !== 32) throw new Error("Mint and token program must be 32 bytes.");
  const base = encodeIntent(request, domain, program, vault, recipient, PROTOCOL_VERSION, WITHDRAW_TOKEN as VaultInstruction);
  base[144] = 1;
  const bytes = new Uint8Array(242);
  bytes.set(base);
  bytes.set(mint, 178);
  bytes.set(tokenProgram, 210);
  return bytes;
}

/** Metaplex Core asset transfer (instruction 6, asset type 2). */
export const CORE_TRANSFER = 6;
/** Core NFT intent: base intent with instruction 6, asset type 2 and amount 1, then asset and Core program (242 bytes). */
export function encodeCoreIntent(
  request: Withdrawal, domain: Uint8Array, program: Uint8Array, vault: Uint8Array, recipient: Uint8Array,
  asset: Uint8Array, coreProgram: Uint8Array,
) {
  if (asset.length !== 32 || coreProgram.length !== 32) throw new Error("Asset and Core program must be 32 bytes.");
  if (request.amount !== 1n) throw new Error("A Core transfer moves exactly one asset.");
  const base = encodeIntent(request, domain, program, vault, recipient, PROTOCOL_VERSION, CORE_TRANSFER as unknown as VaultInstruction);
  base[144] = 2;
  const bytes = new Uint8Array(242);
  bytes.set(base);
  bytes.set(asset, 178);
  bytes.set(coreProgram, 210);
  return bytes;
}
