import { open } from "node:fs/promises";
import { formatSol, VAULT_SIZE } from "../packages/sdk/protocol.ts";

const mainnetGenesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const rpc = process.env.FALQON_MAINNET_RPC_URL || "https://api.mainnet-beta.solana.com";
const artifact = process.argv[2] || "programs/falqon-vault/target/deploy/falqon_vault.so";

async function elfSize() {
  let file;
  try {
    file = await open(artifact, "r");
    const { size } = await file.stat();
    const header = Buffer.alloc(64);
    const { bytesRead } = await file.read(header);
    if (bytesRead !== 64 || header.toString("hex", 0, 4) !== "7f454c46" ||
        ![247, 263].includes(header.readUInt16LE(18)) || // EM_BPF (SBPFv0/v3 toolchains) or EM_SBF (SBPFv1/v2)
         size > 10_485_715) {
      throw new Error("Expected a Solana SBF ELF with a loader-v3-compatible size.");
    }
    return size;
  } finally {
    await file?.close();
  }
}

async function rpcCall(method, params) {
  // An RPC credential can be in the URL. Print only status, method and error codes.
  let response;
  try {
    response = await fetch(rpc, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  } catch (error) {
    const code = error.cause?.code ?? error.name;
    throw new Error(`RPC unavailable for ${method} (${code}).`);
  }
  if (!response.ok) throw new Error(`RPC HTTP ${response.status} for ${method}.`);
  const body = await response.json().catch(() => { throw new Error(`Invalid RPC response for ${method}.`); });
  if (body.error || body.result === undefined) throw new Error(`RPC rejected ${method} (code ${body.error?.code ?? "unknown"}).`);
  return body.result;
}

async function rent(bytes) {
  const value = await rpcCall("getMinimumBalanceForRentExemption", [bytes, { commitment: "finalized" }]);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid rent amount from RPC.");
  return BigInt(value);
}

const sol = (lamports) => `${formatSol(lamports)} SOL`;

try {
  const bytes = await elfSize();
  if (await rpcCall("getGenesisHash", []) !== mainnetGenesis) throw new Error("RPC is not Solana mainnet.");
  // Upgradeable loader: Program state 36 B; ProgramData metadata 45 B; Buffer metadata 37 B.
  const [program, programData, buffer, vault] = await Promise.all([36, bytes + 45, bytes + 37, VAULT_SIZE].map(rent));
  const persistent = program + programData;
  // Agave 2.3.10 can fund a new buffer with the ProgramData rent amount.
  const bufferFunding = buffer > programData ? buffer : programData;
  console.log(`SBF artifact: ${bytes} bytes. Estimate assumes ProgramData is allocated to exactly the ELF length.`);
  console.log(`Program + ProgramData rent: ${sol(persistent)}`);
  console.log(`Temporary buffer minimum rent: ${sol(buffer)}`);
  console.log(`Conservative deploy funding envelope before fees: ${sol(persistent + bufferFunding)}`);
  console.log(`Vault rent per user: ${sol(vault)}`);
  console.log("Transaction fees, optional priority fees, retries and user vaults are separate from deploy funding.");
} catch (error) {
  console.error(error.code === "ENOENT" ? "SBF artifact is missing. Run pnpm run build:vault first." : error.message);
  process.exitCode = 1;
}
