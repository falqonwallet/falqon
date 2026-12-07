const marketPairPath = "solana/csmnxon8fnnmfe28zliuyerpkwbb4xvurmktwwinn5dd";
const seekerPackage = "com.falqonwallet.wallet";

export const seekerStore = {
  packageId: seekerPackage,
  path: "/seeker",
  deepLink: `solanadappstore://details?id=${seekerPackage}`,
} as const;

export const falqMarket = {
  ticker: "FALQ",
  pairPath: marketPairPath,
  chartUrl: `https://dexscreener.com/${marketPairPath}`,
  feedUrl: `https://api.dexscreener.com/latest/dex/pairs/${marketPairPath}`,
  pricePath: "/api/falq-price",
  /** PumpSwap pool token accounts (SOL and FALQ reserves), read on-chain when price APIs refuse the Worker. */
  poolReserves: { sol: "HqBmrP4gzpbwq9qeabWP48C1nctG6iFxowaUmtgoh6dK", falq: "cKXoykhgMURNG38ab3bMYhH9cWdrr4E4t5TCu5CrWk2" },
  refreshSeconds: 30,
} as const;

/** Default token shown in every wallet (Token-2022, metadata-only extensions, no mint or freeze authority). */
export const falqToken = {
  mint: "Fp2Gh2eG6LzEdmVUhdi9abSSmW3tfMmtgJmJgcj2pump",
  tokenProgram: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  symbol: "FALQ",
  name: "Falqon",
  decimals: 6,
  icon: "/tokens/falq.png",
} as const;

export const brand = {
  name: "Falqon",
  product: "Falqon Wallet",
  tagline: "Built for the quantum era.",
  mark: "/brand/logo.svg",
  wordmark: "/brand/wordmark.svg",
  avatar: "/brand/social-avatar.png",
  status: "Experimental",
  rpc: "https://api.devnet.solana.com",
  explorer: "https://explorer.solana.com",
  nist: "https://csrc.nist.gov/pqc-standardization",
  falcon: "https://falcon-sign.info/",
  deploymentEvidence: null,
  /** Public profiles. Footer icons render only for entries with a real URL. */
  social: {
    github: "https://github.com/falqonwallet/falqon" as string | null,
    x: "https://x.com/falqonwallet" as string | null,
  },
  repository: "https://github.com/falqonwallet/falqon",
} as const;

const verificationEnabled = import.meta.env.VITE_FALQON_ENABLE_VAULT === "true";
const cluster = import.meta.env.VITE_FALQON_CLUSTER;
const localRpc = "http://127.0.0.1:8899";
const mainnet = cluster === "mainnet";
export const swapPreview = mainnet && import.meta.env.VITE_FALQON_SWAP_PREVIEW === "true";
/** Sending Metaplex Core assets (vault instruction 6). Enable only once the deployed program includes it. */
export const coreNfts = import.meta.env.VITE_FALQON_CORE_NFTS === "true";
/** Address lookup table (relayer-owned, mainnet) holding the fixed accounts of the FALQ/SOL swap route.
 *  Swap execution is enabled only when it is set; the quote preview works without it. */
export const swapLookupTable = (import.meta.env.VITE_FALQON_SWAP_LOOKUP_TABLE as string | undefined) || "";

// Public, browser-safe RPC endpoints only. Private RPC URLs with API keys belong to the relayer (FALQON_RELAY_RPC).
export const deployment = {
  enabled: verificationEnabled && (cluster === "mainnet" || cluster === "devnet" || cluster === "local"),
  cluster: cluster === "local" ? "Local validator" : mainnet ? "Mainnet" : "Devnet",
  // On mainnet the browser talks to the Worker's read-only proxy (/api/rpc); the Worker itself uses FALQON_RELAY_RPC.
  rpc: cluster === "local" ? localRpc
    : mainnet ? (typeof window !== "undefined" ? `${window.location.origin}/api/rpc` : "https://api.mainnet-beta.solana.com")
    : brand.rpc,
  genesis: cluster === "local"
    ? import.meta.env.VITE_FALQON_GENESIS_HASH ?? ""
    : mainnet ? "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" : "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  program: import.meta.env.VITE_FALQON_PROGRAM_ID ?? "",
  domain: import.meta.env.VITE_FALQON_DEPLOYMENT_DOMAIN ?? "",
};

function explorerUrl(kind: "tx" | "address", value: string) {
  const base = `${brand.explorer}/${kind}/${value}`;
  if (deployment.cluster === "Mainnet") return base;
  if (deployment.cluster === "Local validator") return `${base}?cluster=custom&customUrl=${encodeURIComponent(localRpc)}`;
  return `${base}?cluster=devnet`;
}

/** Transaction page on Solscan (Solana Explorer only for a local validator, which Solscan cannot read). */
export function transactionUrl(signature: string) {
  if (deployment.cluster === "Local validator") return explorerUrl("tx", signature);
  return `https://solscan.io/tx/${signature}${deployment.cluster === "Mainnet" ? "" : "?cluster=devnet"}`;
}

/** Program page on Solscan, which also shows the verified-build and security.txt status. */
export function programUrl(program: string) {
  if (deployment.cluster === "Local validator") return explorerUrl("address", program);
  return `https://solscan.io/account/${program}${deployment.cluster === "Mainnet" ? "" : "?cluster=devnet"}`;
}
