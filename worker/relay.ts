// Narrow fee relayer. It pays Solana network fees for Falqon vault instructions only:
// - init: only when the vault address is already funded with at least the rent-exempt minimum,
//   so a spammer spends more than the relayer does;
// - withdraw/close: only when the Falcon-signed intent repays exactly RELAY_REIMBURSEMENT to the relayer.
// The relayer builds every transaction itself, simulates before sending, and never signs client bytes.
import { Buffer } from "buffer";
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { deployment } from "../packages/config";
import { CLOSE_VAULT, RELAY_REIMBURSEMENT, VAULT_SEED, VAULT_SIZE, WITHDRAW_SOL, withdrawalFields } from "../packages/sdk/protocol";

export type RelayEnv = { FALQON_RELAYER_SECRET?: string; FALQON_RELAY_RPC?: string };

const PUBLIC_KEY_BYTES = 897;
const SIGNATURE_BYTES = 666;
// Withdraw/close use ~200k CU. Base fee (5,000) + priority (260,000 CU × 10,000 µL = 2,600 lamports)
// stays below the 10,000-lamport reimbursement, so the relayer never pays out of pocket for transfers.
const COMPUTE_LIMIT = 260_000;
const MICRO_LAMPORTS_PER_CU = 10_000;
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 12;
const hits = new Map<string, { start: number; count: number }>();

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json", "cache-control": "no-store" },
});

function limited(ip: string) {
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || now - entry.start > WINDOW_MS) { hits.set(ip, { start: now, count: 1 }); return false; }
  entry.count += 1;
  return entry.count > MAX_PER_WINDOW;
}

function relayer(env: RelayEnv) {
  if (!env.FALQON_RELAYER_SECRET) return null;
  const bytes = Uint8Array.from(JSON.parse(env.FALQON_RELAYER_SECRET) as number[]);
  if (bytes.length !== 64) throw new Error("Relayer secret must be a 64-byte keypair array.");
  return Keypair.fromSecretKey(bytes);
}

const decode = (value: unknown, length: number) => {
  if (typeof value !== "string") throw new Error("Malformed request.");
  const bytes = Uint8Array.from(Buffer.from(value, "base64"));
  if (bytes.length !== length) throw new Error("Malformed request.");
  return bytes;
};
const u64 = (value: unknown) => {
  if (typeof value !== "string" || !/^\d{1,20}$/.test(value)) throw new Error("Malformed request.");
  return BigInt(value);
};

export async function handleRelay(request: Request, env: RelayEnv): Promise<Response> {
  if (!deployment.enabled || !deployment.program) return json({ error: "Relay is not configured." }, 503);
  const payer = relayer(env);
  if (!payer) return json({ error: "Relay is not configured." }, 503);
  if (request.method === "GET") {
    return json({ feePayer: payer.publicKey.toBase58(), reimbursement: RELAY_REIMBURSEMENT.toString() });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (limited(request.headers.get("cf-connecting-ip") ?? "local")) return json({ error: "Too many requests. Try again in a minute." }, 429);
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > 4096) return json({ error: "Request too large." }, 413);

  try {
    const body = await request.json() as Record<string, unknown>;
    const connection = new Connection(env.FALQON_RELAY_RPC || deployment.rpc, "confirmed");
    if (await connection.getGenesisHash() !== deployment.genesis) return json({ error: "Relay network mismatch." }, 503);
    const program = new PublicKey(deployment.program);
    const publicKey = decode(body.publicKey, PUBLIC_KEY_BYTES);
    const fingerprint = new Uint8Array(await crypto.subtle.digest("SHA-256", publicKey));
    const [vault] = PublicKey.findProgramAddressSync([VAULT_SEED, fingerprint], program);
    let instruction: TransactionInstruction;

    if (body.action === "init") {
      const account = await connection.getAccountInfo(vault);
      const rent = await connection.getMinimumBalanceForRentExemption(VAULT_SIZE);
      if (!account || !account.owner.equals(SystemProgram.programId) || account.data.length !== 0 || account.lamports < rent) {
        return json({ error: "Deposit at least the activation minimum before activating this vault." }, 400);
      }
      instruction = new TransactionInstruction({
        programId: program,
        keys: [
          { pubkey: payer.publicKey, isWritable: true, isSigner: true },
          { pubkey: vault, isWritable: true, isSigner: false },
          { pubkey: SystemProgram.programId, isWritable: false, isSigner: false },
        ],
        data: Buffer.concat([Buffer.from([0]), Buffer.from(publicKey)]),
      });
    } else if (body.action === "withdraw" || body.action === "close") {
      const recipient = new PublicKey(String(body.recipient));
      if (recipient.equals(vault) || recipient.equals(payer.publicKey)) return json({ error: "Choose a different recipient." }, 400);
      const fields = { amount: u64(body.amount), nonce: u64(body.nonce), expires: u64(body.expires), reimbursement: u64(body.reimbursement) };
      if (fields.reimbursement !== RELAY_REIMBURSEMENT) return json({ error: "Unexpected fee reimbursement." }, 400);
      const signature = decode(body.signature, SIGNATURE_BYTES);
      instruction = new TransactionInstruction({
        programId: program,
        keys: [
          { pubkey: vault, isWritable: true, isSigner: false },
          { pubkey: recipient, isWritable: true, isSigner: false },
          { pubkey: payer.publicKey, isWritable: true, isSigner: true },
        ],
        data: Buffer.concat([
          Buffer.from([body.action === "close" ? CLOSE_VAULT : WITHDRAW_SOL]),
          Buffer.from(withdrawalFields(fields)),
          Buffer.from(signature),
        ]),
      });
    } else {
      return json({ error: "Unknown action." }, 400);
    }

    const block = await connection.getLatestBlockhash("confirmed");
    const transaction = new Transaction({ feePayer: payer.publicKey, ...block })
      .add(ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_LIMIT }))
      .add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: MICRO_LAMPORTS_PER_CU }))
      .add(instruction);
    transaction.sign(payer);
    const simulation = await connection.simulateTransaction(transaction);
    if (simulation.value.err) return json({ error: "The network rejected this request.", detail: simulation.value.err }, 400);
    const signature = await connection.sendRawTransaction(transaction.serialize(), { skipPreflight: true, maxRetries: 8 });
    return json({ signature, blockhash: block.blockhash, lastValidBlockHeight: block.lastValidBlockHeight, vault: vault.toBase58() });
  } catch (error) {
    return json({ error: error instanceof Error && error.message === "Malformed request." ? error.message : "Relay failed. Try again." }, 400);
  }
}

// Read-only JSON-RPC proxy for the browser wallet. Public mainnet RPC rejects browser origins,
// and private RPC URLs carry API keys, so the Worker forwards an allowlisted subset server-side.
const RPC_METHODS = new Set([
  "getGenesisHash", "getAccountInfo", "getBalance", "getMinimumBalanceForRentExemption",
  "getSignaturesForAddress", "getSignatureStatuses", "getSlot", "getLatestBlockhash", "getFeeForMessage",
]);
const rpcHits = new Map<string, { start: number; count: number }>();

export async function handleRpc(request: Request, env: RelayEnv): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const upstream = env.FALQON_RELAY_RPC || deployment.rpc;
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const now = Date.now();
  const entry = rpcHits.get(ip);
  if (!entry || now - entry.start > WINDOW_MS) rpcHits.set(ip, { start: now, count: 1 });
  else if (++entry.count > 240) return json({ jsonrpc: "2.0", error: { code: 429, message: "Too many requests" }, id: null }, 429);
  if (Number(request.headers.get("content-length") ?? "0") > 16_384) return json({ error: "Request too large." }, 413);
  const text = await request.text();
  if (text.length > 16_384) return json({ error: "Request too large." }, 413);
  let payload: unknown;
  try { payload = JSON.parse(text); } catch { return json({ error: "Malformed request." }, 400); }
  const calls = Array.isArray(payload) ? payload : [payload];
  if (calls.length === 0 || calls.length > 10 || !calls.every((call) => call && typeof call === "object" && RPC_METHODS.has((call as { method?: string }).method ?? ""))) {
    return json({ jsonrpc: "2.0", error: { code: -32601, message: "Method not allowed" }, id: null }, 400);
  }
  const reply = await fetch(upstream, { method: "POST", headers: { "content-type": "application/json" }, body: text });
  return new Response(reply.body, { status: reply.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
