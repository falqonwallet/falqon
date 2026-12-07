// Narrow fee relayer. It pays Solana network fees for Falqon vault instructions only:
// - init: only when the vault address is already funded with at least the rent-exempt minimum,
//   so a spammer spends more than the relayer does;
// - withdraw/close: only when the Falcon-signed intent repays exactly RELAY_REIMBURSEMENT to the relayer.
// The relayer builds every transaction itself, simulates before sending, and never signs client bytes.
import { Buffer } from "buffer";
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { deployment } from "../packages/config";
import { CLOSE_VAULT, CORE_TRANSFER, RELAY_REIMBURSEMENT, VAULT_SEED, VAULT_SIZE, WITHDRAW_SOL, WITHDRAW_TOKEN, withdrawalFields } from "../packages/sdk/protocol";
import { associatedTokenAddress, createAssociatedTokenIx, decodeCoreAsset, MPL_CORE, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../packages/sdk/client";
import { relaySwap } from "./swap";

export type RelayEnv = { FALQON_RELAYER_SECRET?: string; FALQON_RELAY_RPC?: string; JUPITER_API_KEY?: string; FALQON_IMAGE_CDN?: string;
  SWAP_STATE?: { get(key: string): Promise<string | null>; put(key: string, value: string): Promise<void> } };

const PUBLIC_KEY_BYTES = 897;
const SIGNATURE_BYTES = 666;
// Withdraw/close use ~200k CU. Base fee (5,000) + priority (300,000 CU × 10,000 µL = 3,000 lamports)
// stays below the 10,000-lamport reimbursement, so the relayer never pays out of pocket for transfers.
const COMPUTE_LIMIT = 300_000;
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

/** Public key of the configured relayer, or null (the secret never leaves this module). */
export function relayerPublicKey(env: RelayEnv) {
  try { return relayer(env)?.publicKey ?? null; } catch { return null; }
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

function tokenAccounts(recipientValue: unknown, mintValue: unknown, programValue: unknown) {
  const recipient = new PublicKey(String(recipientValue));
  const mint = new PublicKey(String(mintValue));
  const tokenProgram = new PublicKey(String(programValue));
  if (!tokenProgram.equals(TOKEN_PROGRAM) && !tokenProgram.equals(TOKEN_2022_PROGRAM)) throw new Error("Malformed request.");
  return { recipient, mint, tokenProgram, destination: associatedTokenAddress(recipient, mint, tokenProgram) };
}

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58(bytes: Uint8Array) {
  let n = 0n; for (const byte of bytes) n = n * 256n + BigInt(byte);
  let out = ""; while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const byte of bytes) { if (byte) break; out = "1" + out; }
  return out;
}
const initKey = (vault: PublicKey) => `https://falqon.internal/relay/init/${vault.toBase58()}`;
const relayCache = () => (typeof caches === "undefined" ? null : (caches as unknown as { default: Cache }).default);
async function pendingInit(vault: PublicKey): Promise<string | null> {
  const hit = await relayCache()?.match(initKey(vault)).catch(() => undefined);
  return hit ? (await hit.json() as { signature: string }).signature : null;
}
async function rememberInit(vault: PublicKey, signature: string) {
  // About one blockhash lifetime: after that the earlier transaction has either landed or expired.
  await relayCache()?.put(initKey(vault), Response.json({ signature }, { headers: { "Cache-Control": "public, max-age=90" } })).catch(() => {});
}

export async function handleRelay(request: Request, env: RelayEnv): Promise<Response> {
  if (!deployment.enabled || !deployment.program) return json({ error: "Relay is not configured." }, 503);
  const payer = relayer(env);
  if (!payer) return json({ error: "Relay is not configured." }, 503);
  if (request.method === "GET") {
    const url = new URL(request.url);
    if (url.searchParams.get("quote") === "token") {
      // Reimbursement for a token transfer: the network fee, plus rent if the recipient has no token account yet.
      try {
        const connection = new Connection(env.FALQON_RELAY_RPC || deployment.rpc, "confirmed");
        const { tokenProgram, destination } = tokenAccounts(url.searchParams.get("recipient"), url.searchParams.get("mint"), url.searchParams.get("tokenProgram"));
        const exists = Boolean(await connection.getAccountInfo(destination));
        const rent = exists ? 0n : BigInt(await connection.getMinimumBalanceForRentExemption(tokenProgram.equals(TOKEN_2022_PROGRAM) ? 170 : 165));
        return json({ feePayer: payer.publicKey.toBase58(), reimbursement: (RELAY_REIMBURSEMENT + rent).toString(), createsAccount: !exists });
      } catch { return json({ error: "Malformed request." }, 400); }
    }
    return json({ feePayer: payer.publicKey.toBase58(), reimbursement: RELAY_REIMBURSEMENT.toString() });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (limited(request.headers.get("cf-connecting-ip") ?? "local")) return json({ error: "Too many requests. Try again in a minute." }, 429);
  const length = Number(request.headers.get("content-length") ?? "0");
  // Swaps carry the Falcon public key, signature and the Jupiter route (~4–5 KB as JSON).
  if (length > 8192) return json({ error: "Request too large." }, 413);

  try {
    const body = await request.json() as Record<string, unknown>;
    const connection = new Connection(env.FALQON_RELAY_RPC || deployment.rpc, "confirmed");
    if (await connection.getGenesisHash() !== deployment.genesis) return json({ error: "Relay network mismatch." }, 503);
    const program = new PublicKey(deployment.program);
    const publicKey = decode(body.publicKey, PUBLIC_KEY_BYTES);
    const fingerprint = new Uint8Array(await crypto.subtle.digest("SHA-256", publicKey));
    const [vault] = PublicKey.findProgramAddressSync([VAULT_SEED, fingerprint], program);
    if (body.action === "swap") return await relaySwap(body, connection, payer, vault, env as RelayEnv & { JUPITER_API_KEY?: string });
    let instruction: TransactionInstruction;
    const prelude: TransactionInstruction[] = [];

    if (body.action === "init") {
      // One activation per vault at a time: a second tab or a double request gets the first transaction instead of
      // paying for a duplicate that the program would reject as already initialized.
      const pending = await pendingInit(vault);
      if (pending) return json({ signature: pending });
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
    } else if (body.action === "withdraw-token") {
      const { recipient, mint, tokenProgram, destination } = tokenAccounts(body.recipient, body.mint, body.tokenProgram);
      if (recipient.equals(vault) || recipient.equals(payer.publicKey)) return json({ error: "Choose a different recipient." }, 400);
      const exists = Boolean(await connection.getAccountInfo(destination));
      const rent = exists ? 0n : BigInt(await connection.getMinimumBalanceForRentExemption(tokenProgram.equals(TOKEN_2022_PROGRAM) ? 170 : 165));
      const fields = { amount: u64(body.amount), nonce: u64(body.nonce), expires: u64(body.expires), reimbursement: u64(body.reimbursement) };
      if (fields.reimbursement !== RELAY_REIMBURSEMENT + rent) return json({ error: "The network fee changed. Review the transfer again." }, 409);
      const signature = decode(body.signature, SIGNATURE_BYTES);
      if (!exists) prelude.push(createAssociatedTokenIx(payer.publicKey, recipient, mint, tokenProgram));
      instruction = new TransactionInstruction({
        programId: program,
        keys: [
          { pubkey: vault, isWritable: true, isSigner: false },
          { pubkey: associatedTokenAddress(vault, mint, tokenProgram), isWritable: true, isSigner: false },
          { pubkey: mint, isWritable: false, isSigner: false },
          { pubkey: destination, isWritable: true, isSigner: false },
          { pubkey: recipient, isWritable: false, isSigner: false },
          { pubkey: tokenProgram, isWritable: false, isSigner: false },
          { pubkey: payer.publicKey, isWritable: true, isSigner: true },
        ],
        data: Buffer.concat([Buffer.from([WITHDRAW_TOKEN]), Buffer.from(withdrawalFields(fields)), Buffer.from(signature)]),
      });
    } else if (body.action === "core-transfer") {
      // Metaplex Core asset owned by the vault. The relayer only pays the fee; the program checks the Falcon signature
      // over (asset, recipient, nonce, expiry, fee) and that exactly this asset moves to exactly this recipient.
      const asset = new PublicKey(String(body.asset));
      const recipient = new PublicKey(String(body.recipient));
      if (recipient.equals(vault) || recipient.equals(payer.publicKey) || recipient.equals(asset)) return json({ error: "Choose a different recipient." }, 400);
      const account = await connection.getAccountInfo(asset);
      const decoded = account && account.owner.equals(MPL_CORE) ? decodeCoreAsset(account.data) : null;
      if (!decoded || !decoded.owner.equals(vault)) return json({ error: "This collectible is not in your vault." }, 400);
      const fields = { amount: 1n, nonce: u64(body.nonce), expires: u64(body.expires), reimbursement: u64(body.reimbursement) };
      if (fields.reimbursement !== RELAY_REIMBURSEMENT) return json({ error: "The network fee changed. Review the transfer again." }, 409);
      const signature = decode(body.signature, SIGNATURE_BYTES);
      instruction = new TransactionInstruction({
        programId: program,
        keys: [
          { pubkey: vault, isWritable: true, isSigner: false },
          { pubkey: asset, isWritable: true, isSigner: false },
          { pubkey: decoded.collection ?? MPL_CORE, isWritable: false, isSigner: false },
          { pubkey: recipient, isWritable: false, isSigner: false },
          { pubkey: payer.publicKey, isWritable: true, isSigner: true },
          { pubkey: MPL_CORE, isWritable: false, isSigner: false },
        ],
        data: Buffer.concat([Buffer.from([CORE_TRANSFER]), Buffer.from(withdrawalFields(fields)), Buffer.from(signature)]),
      });
    } else {
      return json({ error: "Unknown action." }, 400);
    }

    const block = await connection.getLatestBlockhash("confirmed");
    const transaction = new Transaction({ feePayer: payer.publicKey, ...block })
      .add(ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_LIMIT }))
      .add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: MICRO_LAMPORTS_PER_CU }))
      .add(...prelude, instruction);
    transaction.sign(payer);
    if (body.action === "init") {
      // Claim the activation slot before simulating, so a concurrent request sees it.
      if (await pendingInit(vault)) return json({ signature: await pendingInit(vault) });
      await rememberInit(vault, base58(transaction.signature!));
    }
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
  "getSignaturesForAddress", "getSignatureStatuses", "getSlot", "getLatestBlockhash", "getFeeForMessage", "getTransaction",
  "getTokenAccountsByOwner", "getTokenAccountBalance",
]);
const rpcHits = new Map<string, { start: number; count: number }>();

export async function handleRpc(request: Request, env: RelayEnv): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const upstream = env.FALQON_RELAY_RPC || deployment.rpc;
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const now = Date.now();
  const entry = rpcHits.get(ip);
  if (!entry || now - entry.start > WINDOW_MS) rpcHits.set(ip, { start: now, count: 1 });
  else if (++entry.count > 600) return json({ jsonrpc: "2.0", error: { code: 429, message: "Too many requests" }, id: null }, 429);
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

// SOL/USD for the portfolio total. Server-side fetch keeps third-party requests off the signing page.
let priceCache: { at: number; usd: number } | null = null;
export async function handlePrice(): Promise<Response> {
  if (!priceCache || Date.now() - priceCache.at > 60_000) {
    const headers = { accept: "application/json", "user-agent": "falqon-price/1.0" };
    const sources: Array<() => Promise<number | undefined>> = [
      async () => ((await (await fetch("https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd", { headers })).json()) as { solana?: { usd?: number } }).solana?.usd,
      async () => Number(((await (await fetch("https://api.coinbase.com/v2/prices/SOL-USD/spot", { headers })).json()) as { data?: { amount?: string } }).data?.amount),
    ];
    for (const source of sources) {
      try {
        const usd = await source();
        if (typeof usd === "number" && Number.isFinite(usd) && usd > 0) { priceCache = { at: Date.now(), usd }; break; }
      } catch { /* try the next source; keep the last known price */ }
    }
  }
  return priceCache
    ? json({ usd: priceCache.usd, at: priceCache.at })
    : json({ error: "Price unavailable." }, 503);
}
