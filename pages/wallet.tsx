import Head from "next/head";
import { PublicKey } from "@solana/web3.js";
import {
  ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Check, ChevronDown, Clock, Copy, Download, ExternalLink, Eye, EyeOff,
  Image as ImageIcon, LogOut, QrCode, Settings, ShieldCheck, Upload, Wallet as WalletIcon, X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "../components/ui/button";
import { SOL_MINT, SwapPreview, type SwapActions, type SwapToken } from "../components/swap-preview";
import { Collectibles, type CollectibleActions, type Collectible } from "../components/collectibles";
import { swapIntent, type SwapRoute } from "../packages/sdk/swap";
import { brand, coreNfts, deployment, falqMarket, falqToken, swapLookupTable, swapPreview, transactionUrl } from "../packages/config";
import { decryptBackup, encryptBackup, walletStorage, type WalletSecrets } from "../packages/falcon/backup";
import { clearSession, openSession, saveSession, touchSession } from "../packages/falcon/session";
import { loadFalcon, padSignature } from "../packages/falcon";
import { coreIntent, openChain, readVault, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, tokenIntent, vaultIntent, type Chain } from "../packages/sdk/client";
import { CLOSE_VAULT, equalBytes, formatSol, parseSol, RELAY_REIMBURSEMENT, VAULT_SIZE, WITHDRAW_SOL, WITHDRAW_TOKEN, type VaultInstruction } from "../packages/sdk/protocol";
import { formatUnits, parseUnits } from "../packages/sdk/amount";

type Vault = Awaited<ReturnType<typeof readVault>>;
type Snapshot = { chain: Chain; vault: Vault; lamports: bigint; rent: bigint; history: Awaited<ReturnType<Chain["connection"]["getSignaturesForAddress"]>> };
type TokenHolding = { mint: string; program: string; account?: string; amount: bigint; decimals: number; symbol: string; name: string; icon?: string; price?: number | null };
type TokenMeta = { symbol: string; name: string; icon: string | null; price: number | null };
// Names, icons and USD prices for tokens other than FALQ (via the Worker's token proxy). Cached for the page's life;
// prices refresh at most once a minute.
const tokenMeta = new Map<string, TokenMeta>();
let metaFetchedAt = 0;
async function loadTokenMeta(mints: string[]) {
  const missing = mints.filter((mint) => !tokenMeta.has(mint));
  if (!missing.length && Date.now() - metaFetchedAt < 60_000) return;
  const ids = (missing.length ? missing : mints).slice(0, 20);
  if (!ids.length) return;
  const reply = await fetch(`/api/tokens/info?ids=${ids.join(",")}`, { signal: AbortSignal.timeout(4000) });
  if (!reply.ok) return;
  for (const [mint, meta] of Object.entries(await reply.json() as Record<string, TokenMeta>)) tokenMeta.set(mint, meta);
  metaFetchedAt = Date.now();
}
type Review = { to: string; amount: bigint; instruction: VaultInstruction; nonce: bigint; asset: TokenHolding | null; reimbursement: bigint; createsAccount: boolean };
type Stage = "welcome" | "create" | "restore" | "unlock" | "replace";
type Tab = "wallet" | "collectibles" | "activity" | "settings";
type Sheet = null | "send" | "receive" | "close" | "swap";
type Progress = null | "signing" | "submitting" | "confirming" | "done";
type Activity = { signature: string; time: number | null; kind: "received" | "sent" | "activated" | "closed" | "other"; amount: bigint; counterparty?: string; failed: boolean; symbol: string; decimals: number };

const BACKUP_CHALLENGE = new TextEncoder().encode("Falqon wallet backup verification v1");
// Auto-lock after this much inactivity. A refresh within that time reopens the wallet from the session (session.ts).
const LOCK_CHOICES = [5, 15, 60] as const;
const LOCK_KEY = "falqon.autolock-minutes";
const lockMinutes = () => {
  try { const v = Number(localStorage.getItem(LOCK_KEY)); return (LOCK_CHOICES as readonly number[]).includes(v) ? v : 15; } catch { return 15; }
};
const POLL_MS = 15_000;
const TABS: Array<{ id: Tab; label: string; icon: ReactNode }> = [
  { id: "wallet", label: "Wallet", icon: <WalletIcon size={20} /> },
  { id: "collectibles", label: "Collectibles", icon: <ImageIcon size={20} /> },
  { id: "activity", label: "Activity", icon: <Clock size={20} /> },
  { id: "settings", label: "Settings", icon: <Settings size={20} /> },
];
const errorText = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Try again.";
const short = (value: string, size = 4) => `${value.slice(0, size)}…${value.slice(-size)}`;
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const usd = (sol: bigint, price: number | null) => price === null ? null
  : (Number(sol) / 1e9 * price).toLocaleString("en-US", { style: "currency", currency: "USD" });

function erase(keys: WalletSecrets | null) {
  keys?.secretKey.fill(0);
  keys?.feeSeed.fill(0);
}

async function checkKeys(keys: WalletSecrets) {
  const falcon = await loadFalcon();
  const proof = falcon.sign(BACKUP_CHALLENGE, keys.secretKey);
  if (!falcon.verify(BACKUP_CHALLENGE, proof, keys.publicKey)) throw new Error("This backup’s keys don’t match. Try another file.");
}

async function readBackup(file: File | null) {
  if (!file || file.size === 0 || file.size > 4096) throw new Error("Choose your falqon-backup.json file.");
  return file.text();
}

function downloadBackup(value: string) {
  const url = URL.createObjectURL(new Blob([value], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "falqon-backup.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function relay(body?: Record<string, string>) {
  const response = await fetch("/api/relay", body
    ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
    : undefined);
  const data = await response.json().catch(() => ({})) as { error?: string; signature?: string; feePayer?: string };
  if (!response.ok) throw new Error(data.error ?? "The network is busy. Try again.");
  return data;
}

async function confirm(chain: Chain, signature: string) {
  for (let attempt = 0; attempt < 90; attempt++) {
    const { value: [status] } = await chain.connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
    if (status?.err) throw new Error("The transaction failed on-chain. No funds moved.");
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("Confirmation is taking longer than usual. Check Activity before retrying.");
}

// Confirmed transactions never change, so each is fetched once per page load instead of on every refresh.
const activityCache = new Map<string, Activity>();
let rentCache: { size: number; lamports: number } | null = null;

/** Reads real transactions (vault and its token accounts) and describes them from the vault's point of view. */
async function loadActivity(chain: Chain, history: Snapshot["history"], symbols: Map<string, string>): Promise<Activity[]> {
  const items = await Promise.all(history.slice(0, 15).map(async (entry): Promise<Activity> => {
    const cached = activityCache.get(entry.signature);
    if (cached) return cached;
    const item = await describe(chain, entry, symbols);
    if (item.kind !== "other") activityCache.set(entry.signature, item);
    return item;
  }));
  return items;
}

async function describe(chain: Chain, entry: Snapshot["history"][number], symbols: Map<string, string>): Promise<Activity> {
  const vault = chain.vault.toBase58();
  {
    const base = { signature: entry.signature, time: entry.blockTime ?? null, failed: Boolean(entry.err), amount: 0n, symbol: "SOL", decimals: 9 };
    try {
      const tx = await chain.connection.getTransaction(entry.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      if (!tx?.meta) return { ...base, kind: "other" };
      const meta = tx.meta;
      // Token movements of accounts owned by the vault take priority over the small SOL fee repayment.
      const pre = new Map((meta.preTokenBalances ?? []).map((b) => [b.accountIndex, b]));
      for (const post of meta.postTokenBalances ?? []) {
        if (post.owner !== vault) continue;
        const delta = BigInt(post.uiTokenAmount.amount) - BigInt(pre.get(post.accountIndex)?.uiTokenAmount.amount ?? "0");
        if (delta === 0n) continue;
        const other = (meta.postTokenBalances ?? []).find((b) => b.mint === post.mint && b.owner !== vault);
        const symbol = symbols.get(post.mint) ?? short(post.mint);
        return { ...base, kind: delta > 0n ? "received" : "sent", amount: delta > 0n ? delta : -delta, counterparty: other?.owner, symbol, decimals: post.uiTokenAmount.decimals };
      }
      const keys = tx.transaction.message.getAccountKeys().staticAccountKeys.map((key) => key.toBase58());
      const index = keys.indexOf(vault);
      if (index < 0) return { ...base, kind: "other" };
      const changes = keys.map((key, i) => ({ key, change: BigInt(meta.postBalances[i]) - BigInt(meta.preBalances[i]) }));
      const delta = changes[index].change;
      if (delta > 0n) {
        const from = changes.filter((_, i) => i !== index).sort((a, b) => (a.change < b.change ? -1 : 1))[0];
        return { ...base, kind: "received", amount: delta, counterparty: from?.key };
      }
      if (delta < 0n) {
        const to = changes.filter((_, i) => i !== index && i !== 0).sort((a, b) => (a.change > b.change ? -1 : 1))[0];
        const closed = meta.postBalances[index] === 0;
        return { ...base, kind: closed ? "closed" : "sent", amount: to && to.change > 0n ? to.change : -delta, counterparty: to?.key };
      }
      return { ...base, kind: "activated" };
    } catch { return { ...base, kind: "other" }; }
  }
}

function FileDrop({ name }: { name: string }) {
  const [label, setLabel] = useState("");
  return <label className="w-drop">
    <Upload size={18} aria-hidden="true" />
    <span>{label || "Choose falqon-backup.json"}</span>
    <input required type="file" name={name} accept="application/json,.json" onChange={(event) => setLabel(event.currentTarget.files?.[0]?.name ?? "")} />
  </label>;
}

function Password({ name = "password", label = "Password", create = false }: { name?: string; label?: string; create?: boolean }) {
  const [shown, setShown] = useState(false);
  return <label className="w-field">
    <span>{label}</span>
    <span className="w-field-row">
      <input required name={name} type={shown ? "text" : "password"} minLength={create ? 12 : undefined} maxLength={1024}
        autoComplete={create ? "new-password" : "current-password"} />
      <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? "Hide password" : "Show password"}>
        {shown ? <EyeOff size={17} /> : <Eye size={17} />}
      </button>
    </span>
    {create && <small>At least 12 characters. There is no reset, so write it down.</small>}
  </label>;
}

function Row({ label, value, mono, action }: { label: string; value: ReactNode; mono?: boolean; action?: ReactNode }) {
  return <div className="w-row"><span>{label}</span><span className={mono ? "w-mono" : undefined}>{value}</span>{action}</div>;
}

export default function Wallet() {
  const secrets = useRef<WalletSecrets | null>(null);
  const pending = useRef(false);
  const generation = useRef(0);
  const activating = useRef(false);
  const [encrypted, setEncrypted] = useState<string | undefined>();
  const [ready, setReady] = useState(false);
  const [stage, setStage] = useState<Stage>("welcome");
  const [replaceWith, setReplaceWith] = useState<"create" | "restore">("create");
  const [unlocked, setUnlocked] = useState(false);
  const [verified, setVerified] = useState(false);
  const [autoLock, setAutoLock] = useState(15);
  useEffect(() => setAutoLock(lockMinutes()), []);
  const [downloaded, setDownloaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [activity, setActivity] = useState<Activity[] | null>(null);
  const [price, setPrice] = useState<number | null>(null);
  const [falqPrice, setFalqPrice] = useState<number | null>(null);
  const [tokens, setTokens] = useState<TokenHolding[] | null>(null);
  const [asset, setAsset] = useState<string>("SOL");
  const [nfts, setNfts] = useState<Collectible[] | null>(null);
  const [nftError, setNftError] = useState("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [tab, setTab] = useState<Tab>("wallet");
  const [sheet, setSheet] = useState<Sheet>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [progress, setProgress] = useState<Progress>(null);
  const [signature, setSignature] = useState("");
  const [menu, setMenu] = useState(false);
  const [qr, setQr] = useState("");
  const [fingerprint, setFingerprint] = useState("");

  const notify = useCallback((text: string) => { setToast(text); setTimeout(() => setToast((value) => (value === text ? "" : value)), 3200); }, []);

  const lock = useCallback((keepSession?: boolean) => {
    if (keepSession !== true) clearSession();
    generation.current += 1;
    erase(secrets.current);
    secrets.current = null;
    setUnlocked(false);
    setSnapshot(null);
    setActivity(null);
    setSheet(null);
    setReview(null);
    setProgress(null);
    setMenu(false);
    setQr("");
    setError("");
    setStage("unlock");
  }, []);

  useEffect(() => {
    let alive = true;
    walletStorage().then(async (value) => {
      if (!alive) return;
      setEncrypted(value);
      setStage(value ? "unlock" : "welcome");
      // A live session (same browser, within the auto-lock time) reopens the wallet without the password.
      const keys = value ? await openSession(value).catch(() => null) : null;
      if (keys && alive) {
        try {
          await checkKeys(keys);
          secrets.current = keys;
          setVerified(true);
          setUnlocked(true);
          setReady(true);
          run((assertActive) => connect(keys, assertActive));
          return;
        } catch { erase(keys); await clearSession(); }
      }
      if (alive) setReady(true);
    }).catch((failure: unknown) => { if (alive) { setError(errorText(failure)); setReady(true); } });
    const fromHash = window.location.hash.slice(1) as Tab;
    if (TABS.some((item) => item.id === fromHash)) setTab(fromHash);
    return () => { alive = false; generation.current += 1; erase(secrets.current); };
  }, []);

  useEffect(() => {
    if (!unlocked) return;
    let timer: ReturnType<typeof setTimeout>;
    const idle = autoLock * 60_000;
    let touched = Date.now();
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => lock(), idle);
      if (Date.now() - touched > 30_000) { touched = Date.now(); touchSession(idle).catch(() => {}); }
    };
    // Leaving the page erases the keys from memory but keeps the session, so a refresh reopens the wallet.
    const hide = () => lock(true);
    reset();
    window.addEventListener("keydown", reset);
    window.addEventListener("pointerdown", reset);
    window.addEventListener("pagehide", hide);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", reset);
      window.removeEventListener("pointerdown", reset);
      window.removeEventListener("pagehide", hide);
    };
  }, [unlocked, lock, autoLock]);

  const address = snapshot?.chain.vault.toBase58() ?? "";
  useEffect(() => {
    if (!address) return;
    let live = true;
    import("qrcode").then(({ toDataURL }) => toDataURL(address, { width: 520, margin: 1 }))
      .then((value) => { if (live) setQr(value); }).catch(() => {});
    return () => { live = false; };
  }, [address]);

  // Real SOL/USD price for the portfolio total; hidden if unavailable.
  useEffect(() => {
    if (!unlocked) return;
    let live = true;
    const load = () => {
      fetch("/api/price").then((r) => (r.ok ? r.json() : null)).then((data: { usd?: number } | null) => {
        if (live && typeof data?.usd === "number") setPrice(data.usd);
      }).catch(() => {});
      fetch(falqMarket.pricePath).then((r) => (r.ok ? r.json() : null)).then((data: { priceUsd?: number } | null) => {
        if (live && typeof data?.priceUsd === "number") setFalqPrice(data.priceUsd);
      }).catch(() => {});
    };
    load();
    const timer = setInterval(load, 30_000);
    return () => { live = false; clearInterval(timer); };
  }, [unlocked]);

  function selectTab(next: Tab) {
    setTab(next);
    setMenu(false);
    history.replaceState(null, "", `#${next}`);
  }

  async function run(operation: (assertActive: () => void) => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    const start = generation.current;
    const assertActive = () => { if (start !== generation.current) throw new Error("The wallet locked before this finished. Unlock it and try again."); };
    setBusy(true);
    setError("");
    try { await operation(assertActive); }
    catch (failure) { if (start === generation.current) setError(errorText(failure)); }
    finally { pending.current = false; setBusy(false); }
  }

  const refresh = useCallback(async (chain: Chain) => {
    const [vault, lamports, rent, history, classic, extended] = await Promise.all([
      readVault(chain), chain.connection.getBalance(chain.vault),
      rentCache?.size === VAULT_SIZE ? rentCache.lamports
        : chain.connection.getMinimumBalanceForRentExemption(VAULT_SIZE).then((lamports) => { rentCache = { size: VAULT_SIZE, lamports }; return lamports; }),
      chain.connection.getSignaturesForAddress(chain.vault, { limit: 12 }),
      chain.connection.getParsedTokenAccountsByOwner(chain.vault, { programId: TOKEN_PROGRAM }),
      chain.connection.getParsedTokenAccountsByOwner(chain.vault, { programId: TOKEN_2022_PROGRAM }),
    ]);
    const holdings: TokenHolding[] = [
      ...classic.value.map((entry) => ({ entry, program: TOKEN_PROGRAM.toBase58() })),
      ...extended.value.map((entry) => ({ entry, program: TOKEN_2022_PROGRAM.toBase58() })),
    ].map(({ entry, program }) => {
      const info = (entry.account.data as { parsed: { info: { mint: string; tokenAmount: { amount: string; decimals: number } } } }).parsed.info;
      const known = info.mint === falqToken.mint;
      return { mint: info.mint, program, account: entry.pubkey.toBase58(), amount: BigInt(info.tokenAmount.amount), decimals: info.tokenAmount.decimals,
        symbol: known ? falqToken.symbol : short(info.mint), name: known ? falqToken.name : "Token", icon: known ? falqToken.icon : undefined };
    });
    // FALQ is always listed (0 until the wallet holds some); other tokens follow by balance.
    if (!holdings.some((h) => h.mint === falqToken.mint)) {
      holdings.push({ mint: falqToken.mint, program: falqToken.tokenProgram, amount: 0n, decimals: falqToken.decimals, symbol: falqToken.symbol, name: falqToken.name, icon: falqToken.icon });
    }
    const others = holdings.filter((h) => h.mint !== falqToken.mint).map((h) => h.mint);
    if (others.length) await loadTokenMeta(others).catch(() => {});
    for (const h of holdings) {
      const meta = h.mint === falqToken.mint ? undefined : tokenMeta.get(h.mint);
      if (meta) Object.assign(h, { symbol: meta.symbol, name: meta.name, icon: meta.icon ?? undefined, price: meta.price });
    }
    const usdOf = (h: TokenHolding) => (h.price ? Number(h.amount) / 10 ** h.decimals * h.price : 0);
    holdings.sort((a, b) => (a.mint === falqToken.mint ? -1 : b.mint === falqToken.mint ? 1 : usdOf(b) - usdOf(a) || (a.amount > b.amount ? -1 : 1)));
    // Incoming token transfers touch the vault's token accounts, not the vault itself, so merge their history.
    const extra = await Promise.all(holdings.filter((h) => h.account).slice(0, 6)
      .map((h) => chain.connection.getSignaturesForAddress(new PublicKey(h.account!), { limit: 8 }).catch(() => [])));
    const seen = new Set<string>();
    const merged = [...history, ...extra.flat()].filter((entry) => !seen.has(entry.signature) && seen.add(entry.signature))
      .sort((a, b) => b.slot - a.slot).slice(0, 15);
    setSnapshot({ chain, vault, lamports: BigInt(lamports), rent: BigInt(rent), history: merged });
    setTokens(holdings);
    loadActivity(chain, merged, new Map(holdings.map((h) => [h.mint, h.symbol]))).then(setActivity).catch(() => setActivity([]));
  }, []);

  useEffect(() => {
    if (!unlocked || !verified || !snapshot) return;
    const timer = setInterval(() => { refresh(snapshot.chain).catch(() => {}); }, POLL_MS);
    return () => clearInterval(timer);
  }, [unlocked, verified, snapshot, refresh]);

  // Activate the vault automatically once the address holds the rent minimum.
  useEffect(() => {
    if (!snapshot || snapshot.vault || !verified || !secrets.current || activating.current) return;
    if (snapshot.lamports < snapshot.rent) return;
    activating.current = true;
    const publicKey = b64(secrets.current.publicKey);
    run(async (assertActive) => {
      notify("Activating your vault…");
      const { signature: value } = await relay({ action: "init", publicKey });
      await confirm(snapshot.chain, value!);
      assertActive();
      notify("Your vault is active");
      await refresh(snapshot.chain);
    }).finally(() => { activating.current = false; });
  }, [snapshot, verified, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  async function connect(keys: WalletSecrets, assertActive: () => void) {
    setFingerprint([...new Uint8Array(await crypto.subtle.digest("SHA-256", keys.publicKey))].map((b) => b.toString(16).padStart(2, "0")).join(""));
    if (!deployment.enabled) return;
    const chain = await openChain(deployment, keys.publicKey);
    assertActive();
    await refresh(chain);
  }

  function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const password = String(data.get("password") ?? "");
    const confirmation = String(data.get("confirm") ?? "");
    const file = data.get("file");
    form.reset();
    return run(async (assertActive) => {
      let opened: WalletSecrets | null = null;
      try {
        let envelope = stage === "unlock" ? encrypted : undefined;
        if (stage === "unlock") {
          opened = await decryptBackup(envelope!, password);
        } else if (stage === "restore") {
          envelope = await readBackup(file instanceof File ? file : null);
          opened = await decryptBackup(envelope, password);
        } else {
          if (password.length < 12) throw new Error("Use at least 12 characters.");
          if (password !== confirmation) throw new Error("The passwords don’t match.");
          const falcon = await loadFalcon();
          opened = { ...falcon.generate(), feeSeed: crypto.getRandomValues(new Uint8Array(32)) };
          envelope = await encryptBackup(opened, password);
        }
        await checkKeys(opened);
        assertActive();
        if (stage !== "unlock") {
          await walletStorage(envelope);
          setEncrypted(envelope);
        }
        setVerified(stage !== "create");
        secrets.current = opened;
        opened = null;
        await saveSession(secrets.current, envelope!, lockMinutes() * 60_000).catch(() => {});
        setUnlocked(true);
        await connect(secrets.current, assertActive);
      } finally { erase(opened); }
    });
  }

  function verifyBackup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    event.currentTarget.reset();
    const file = data.get("file");
    const password = String(data.get("password") ?? "");
    return run(async () => {
      const recovered = await decryptBackup(await readBackup(file instanceof File ? file : null), password);
      try {
        await checkKeys(recovered);
        if (!secrets.current || !equalBytes(recovered.publicKey, secrets.current.publicKey)) throw new Error("This backup belongs to a different wallet.");
        setVerified(true);
        notify("Backup verified");
      } finally { erase(recovered); }
    });
  }

  function openSheet(next: Sheet) {
    setSheet(next);
    setAsset("SOL");
    setReview(null);
    setProgress(null);
    setSignature("");
    setError("");
    setMenu(false);
  }

  function reviewSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const everything = sheet === "close";
    return run(async () => {
      if (!snapshot?.vault) throw new Error("Your vault isn’t active yet.");
      let to: PublicKey;
      try { to = new PublicKey(String(form.get("to") ?? "").trim()); } catch { throw new Error("Enter a valid Solana address."); }
      if (to.equals(snapshot.chain.vault)) throw new Error("That’s your own address.");
      const current = await readVault(snapshot.chain);
      if (!current) throw new Error("Your vault isn’t active yet.");
      const holding = everything || asset === "SOL" ? null : tokens?.find((token) => token.mint === asset) ?? null;
      const raw = String(form.get("amount") ?? "").trim();
      if (holding) {
        const amount = parseUnits(raw, holding.decimals);
        if (amount > holding.amount) throw new Error(`Not enough ${holding.symbol}.`);
        const quote = await fetch(`/api/relay?quote=token&recipient=${to.toBase58()}&mint=${holding.mint}&tokenProgram=${holding.program}`)
          .then((r) => r.json() as Promise<{ reimbursement?: string; createsAccount?: boolean; error?: string }>);
        if (!quote.reimbursement) throw new Error(quote.error ?? "The network is busy. Try again.");
        const reimbursement = BigInt(quote.reimbursement);
        if (reimbursement > current.balance) throw new Error("Not enough SOL for the network fee. Add a little SOL first.");
        setReview({ to: to.toBase58(), amount, instruction: WITHDRAW_TOKEN, nonce: current.nonce, asset: holding, reimbursement, createsAccount: Boolean(quote.createsAccount) });
        return;
      }
      const amount = everything ? current.total - RELAY_REIMBURSEMENT : parseSol(raw);
      if (!everything && amount + RELAY_REIMBURSEMENT > current.balance) throw new Error("Not enough SOL. Leave room for the network fee.");
      if (amount <= 0n) throw new Error("Not enough SOL to send.");
      setReview({ to: to.toBase58(), amount, instruction: everything ? CLOSE_VAULT : WITHDRAW_SOL, nonce: current.nonce, asset: null, reimbursement: RELAY_REIMBURSEMENT, createsAccount: false });
    });
  }

  function send() {
    const details = review;
    if (!details || !snapshot) return;
    return run(async (assertActive) => {
      const keys = secrets.current;
      if (!keys) throw new Error("Unlock the wallet first.");
      const { chain } = snapshot;
      setProgress("signing");
      const current = await readVault(chain);
      if (!current || current.nonce !== details.nonce) throw new Error("Your balance changed. Review the transfer again.");
      const { feePayer } = await relay();
      if (!feePayer) throw new Error("The network is busy. Try again.");
      const expires = BigInt(await chain.connection.getSlot("confirmed")) + 150n;
      const request = { amount: details.amount, nonce: current.nonce, expires, reimbursement: details.reimbursement };
      const recipient = new PublicKey(details.to);
      const falcon = await loadFalcon();
      assertActive();
      const token = details.asset;
      const intent = token
        ? tokenIntent(chain, recipient, new PublicKey(token.mint), new PublicKey(token.program), request)
        : vaultIntent(chain, recipient, request, current.version, details.instruction);
      const proof = falcon.sign(intent, keys.secretKey);
      if (!falcon.verify(intent, proof, keys.publicKey)) throw new Error("The signature failed a local check, so nothing was sent.");
      setProgress("submitting");
      const { signature: value } = await relay({
        action: token ? "withdraw-token" : details.instruction === CLOSE_VAULT ? "close" : "withdraw",
        ...(token ? { mint: token.mint, tokenProgram: token.program } : {}),
        publicKey: b64(keys.publicKey), recipient: details.to,
        amount: request.amount.toString(), nonce: request.nonce.toString(), expires: request.expires.toString(),
        reimbursement: request.reimbursement.toString(), signature: b64(padSignature(proof)),
      });
      setSignature(value!);
      setProgress("confirming");
      await confirm(chain, value!);
      assertActive();
      setProgress("done");
      await refresh(chain);
    }).finally(() => setProgress((value) => (value === "done" ? value : null)));
  }

  // Collectibles: the vault's NFTs (DAS via the Worker); Metaplex Core assets can be sent (vault instruction 6).
  const vaultAddress = snapshot?.chain.vault.toBase58();
  const loadNfts = useCallback(async (owner: string) => {
    try {
      const reply = await fetch(`/api/nfts?owner=${owner}`);
      const data = await reply.json() as { items?: Collectible[]; error?: string };
      if (!reply.ok || !data.items) throw new Error(data.error ?? "Collectibles are unavailable right now.");
      setNfts(data.items); setNftError("");
    } catch (problem) { setNfts([]); setNftError(problem instanceof Error ? problem.message : "Collectibles are unavailable right now."); }
  }, []);
  useEffect(() => { if (tab === "collectibles" && vaultAddress) loadNfts(vaultAddress); }, [tab, vaultAddress, loadNfts]);
  const collectibleActions: CollectibleActions = {
    canSend: coreNfts && Boolean(snapshot?.vault),
    blocked: coreNfts ? "Activate your vault to send collectibles." : undefined,
    fee: `${formatSol(RELAY_REIMBURSEMENT)} SOL`,
    validate: (value) => {
      try { const to = new PublicKey(value); return snapshot && to.equals(snapshot.chain.vault) ? "That’s your own address." : null; }
      catch { return "Enter a valid Solana address."; }
    },
    send: async (item, to, onPhase) => {
      const keys = secrets.current;
      if (!keys || !snapshot) throw new Error("Unlock the wallet first.");
      const { chain } = snapshot;
      const current = await readVault(chain);
      if (!current) throw new Error("Your vault isn’t active yet.");
      if (current.balance < RELAY_REIMBURSEMENT) throw new Error("Not enough SOL for the network fee. Add a little SOL first.");
      const recipient = new PublicKey(to);
      const expires = BigInt(await chain.connection.getSlot("confirmed")) + 150n;
      const request = { amount: 1n, nonce: current.nonce, expires, reimbursement: RELAY_REIMBURSEMENT };
      const falcon = await loadFalcon();
      const intent = coreIntent(chain, recipient, new PublicKey(item.id), request);
      const proof = falcon.sign(intent, keys.secretKey);
      if (!falcon.verify(intent, proof, keys.publicKey)) throw new Error("The signature failed a local check, so nothing was sent.");
      const padded = padSignature(proof);
      onPhase("signed", [...padded].map((b) => b.toString(16).padStart(2, "0")).join(""));
      onPhase("submitting");
      const { signature: value } = await relay({
        action: "core-transfer", publicKey: b64(keys.publicKey), asset: item.id, recipient: to,
        nonce: request.nonce.toString(), expires: request.expires.toString(), reimbursement: request.reimbursement.toString(), signature: b64(padded),
      });
      onPhase("confirming");
      await confirm(chain, value!);
      onPhase("done");
      refresh(chain).catch(() => {});
      loadNfts(chain.vault.toBase58());
      return { explorer: transactionUrl(value!) };
    },
  };

  // Falcon-authorized swaps (enabled when the swap lookup table is configured).
  const tableKey = (vault: string) => `falqon.swap-table.${vault}`;
  const readTable = (vault: string) => { try { return localStorage.getItem(tableKey(vault)); } catch { return null; } };
  const swapActions: SwapActions | undefined = swapLookupTable && snapshot?.vault ? {
    balanceOf: (mint) => mint === SOL_MINT ? (active ? balance : null) : (tokens?.find((t) => t.mint === mint)?.amount ?? (tokens ? 0n : null)),
    search: async (query) => {
      const reply = await fetch(`/api/tokens/search?query=${encodeURIComponent(query)}`);
      if (!reply.ok) return [];
      return (await reply.json() as SwapToken[]).map((t) => ({ mint: t.mint, symbol: t.symbol, name: t.name, decimals: t.decimals, icon: t.icon, price: t.price ?? null }));
    },
    prices: async (mints) => {
      const reply = await fetch(`/api/tokens/prices?ids=${mints.join(",")}`);
      return reply.ok ? await reply.json() as Record<string, number | null> : {};
    },
    prepare: async (input, output, amount, slippage, signal) => {
      const vault = snapshot.chain.vault.toBase58();
      const params = new URLSearchParams({ vault, inputMint: input.mint, outputMint: output.mint, amount: amount.toString(), slippage: String(slippage) });
      const table = readTable(vault);
      if (table) params.set("table", table);
      const reply = await fetch(`/api/swap/build?${params}`, { cache: "no-store", signal });
      const data = await reply.json() as { error?: string; route: SwapRoute; outAmount: string; minOut: string; reimbursement: string; jupiterTables: string[];
        table: string | null; costs: { fee: number; wsolRent: number; setup: number }; setupNeeded: boolean;
        input: { tokenProgram: string; decimals: number }; output: { tokenProgram: string; decimals: number } };
      if (!reply.ok) throw new Error(data.error ?? "Could not get a price.");
      if (data.table) { try { localStorage.setItem(tableKey(vault), data.table); } catch { /* optional */ } }
      return { input: { ...input, decimals: data.input.decimals }, output: { ...output, decimals: data.output.decimals }, amount,
        outAmount: BigInt(data.outAmount), minOut: BigInt(data.minOut), reimbursement: BigInt(data.reimbursement), costs: data.costs,
        setupNeeded: data.setupNeeded, key: `${input.mint}:${output.mint}:${amount}`,
        route: { route: data.route, jupiterTables: data.jupiterTables, table: data.table, inputProgram: data.input.tokenProgram, outputProgram: data.output.tokenProgram } };
    },
    authorize: async (prepared, onPhase) => {
      const keys = secrets.current;
      if (!keys || !snapshot) throw new Error("Unlock the wallet first.");
      const { chain } = snapshot;
      const current = await readVault(chain);
      if (!current) throw new Error("Activate your vault before swapping.");
      const plan = prepared.route as { route: SwapRoute; jupiterTables: string[]; table: string | null; inputProgram: string; outputProgram: string };
      const expires = BigInt(await chain.connection.getSlot("confirmed")) + 400n; // program cap: 450 slots
      const terms = { amount: prepared.amount, minOut: prepared.minOut, nonce: current.nonce, expires, reimbursement: prepared.reimbursement };
      const input = { mint: new PublicKey(prepared.input.mint), tokenProgram: new PublicKey(plan.inputProgram) };
      const output = { mint: new PublicKey(prepared.output.mint), tokenProgram: new PublicKey(plan.outputProgram) };
      const domain = [...chain.deploymentDomain].map((b) => b.toString(16).padStart(2, "0")).join("");
      const falcon = await loadFalcon();
      const intent = await swapIntent(domain, chain.program, chain.vault, input, output, terms, plan.route);
      const proof = falcon.sign(intent, keys.secretKey);
      if (!falcon.verify(intent, proof, keys.publicKey)) throw new Error("The signature failed a local check, so nothing was sent.");
      const padded = padSignature(proof);
      onPhase("signed", [...padded].map((b) => b.toString(16).padStart(2, "0")).join(""));
      onPhase("submitting");
      // First swaps with a token need one-time setup; the relayer does one step per request and answers 202 until
      // it is ready, so the same signed request is repeated (the signature stays valid for a few minutes).
      const payload = { action: "swap", publicKey: b64(keys.publicKey), inputMint: prepared.input.mint, outputMint: prepared.output.mint,
        route: plan.route, jupiterTables: plan.jupiterTables, table: plan.table ?? undefined,
        amount: terms.amount.toString(), minOut: terms.minOut.toString(), nonce: terms.nonce.toString(), expires: terms.expires.toString(),
        reimbursement: terms.reimbursement.toString(), signature: b64(padded) };
      let reply: Response;
      let data: { signature?: string; error?: string; table?: string | null; pending?: string };
      for (let step = 0; ; step++) {
        reply = await fetch("/api/relay", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
        data = await reply.json().catch(() => ({}));
        if (data.table) { payload.table = data.table; try { localStorage.setItem(tableKey(chain.vault.toBase58()), data.table); } catch { /* optional */ } }
        if (reply.status !== 202 || step >= 10) break;
        await new Promise((r) => setTimeout(r, 1500));
      }
      if (!reply.ok || !data.signature) throw new Error(data.error ?? "The network is busy. Try again.");
      onPhase("confirming");
      await confirm(chain, data.signature);
      onPhase("done");
      refresh(chain).catch(() => {});
      return { explorer: transactionUrl(data.signature) };
    },
  } : undefined;

  function copy(value: string, label = "Address copied") {
    navigator.clipboard.writeText(value).then(() => notify(label)).catch(() => {});
  }

  // ---------------------------------------------------------------- onboarding

  if (!ready || !unlocked || !verified) {
    return <section className="w-gate">
      <Head><title>Wallet | Falqon</title></Head>
      <img className="w-gate-mark" src={brand.mark} width={44} height={42} alt="" />
      {!ready ? <><h1 className="sr-only">Falqon Wallet</h1><div className="w-skel w-skel-title" /><div className="w-skel w-skel-line" /></>
        : unlocked ? <>
          <p className="w-kicker">One last step</p>
          <h1>Save your backup</h1>
          <p className="w-lead">Your backup file and password are the only way to recover this wallet. Nobody, including Falqon, can reset it.</p>
          <ol className="w-steps">
            <li data-done={downloaded || undefined}>
              <div><strong>Download your backup</strong><span>Keep it somewhere safe, outside this browser.</span></div>
              <Button variant={downloaded ? "outline" : "primary"} onClick={() => { if (encrypted) { downloadBackup(encrypted); setDownloaded(true); } }}>
                <Download size={16} /> {downloaded ? "Download again" : "Download"}
              </Button>
            </li>
            <li>
              <div><strong>Check that it opens</strong><span>Choose the file you just saved and enter your password.</span></div>
              <form className="w-form" onSubmit={verifyBackup}>
                <FileDrop name="file" />
                <Password />
                <Button type="submit" disabled={busy || !downloaded}>{busy ? "Checking…" : "Check backup"}</Button>
              </form>
            </li>
          </ol>
        </> : stage === "welcome" ? <>
          <h1>Your Solana wallet, secured by Falcon-512.</h1>
          <p className="w-lead">Create a wallet in seconds. Your keys are generated and kept on this device.</p>
          <div className="w-gate-actions">
            <Button onClick={() => { setError(""); setStage("create"); }}>Create wallet</Button>
            <Button variant="outline" onClick={() => { setError(""); setStage("restore"); }}>Restore from backup</Button>
          </div>
        </> : stage === "create" ? <form className="w-form" onSubmit={open}>
          <h1>Create your wallet</h1>
          <p className="w-lead">This password encrypts your wallet and its backup file.</p>
          <Password create />
          <Password name="confirm" label="Confirm password" create />
          <Button type="submit" disabled={busy}>{busy ? "Creating…" : "Create wallet"}</Button>
          <button type="button" className="w-link" onClick={() => setStage(encrypted ? "unlock" : "welcome")}>Back</button>
        </form> : stage === "restore" ? <form className="w-form" onSubmit={open}>
          <h1>Restore your wallet</h1>
          <p className="w-lead">Choose your backup file and enter the password you created it with.</p>
          <FileDrop name="file" />
          <Password />
          <Button type="submit" disabled={busy}>{busy ? "Restoring…" : "Restore wallet"}</Button>
          <button type="button" className="w-link" onClick={() => setStage(encrypted ? "unlock" : "welcome")}>Back</button>
        </form> : stage === "unlock" ? <form className="w-form" onSubmit={open}>
          <h1>Welcome back</h1>
          <p className="w-lead">Enter your password to unlock this wallet.</p>
          <Password />
          <Button type="submit" disabled={busy}>{busy ? "Unlocking…" : "Unlock"}</Button>
          <div className="w-gate-links">
            <button type="button" className="w-link" onClick={() => { setError(""); setReplaceWith("create"); setStage("replace"); }}>Create a new wallet</button>
            <button type="button" className="w-link" onClick={() => { setError(""); setReplaceWith("restore"); setStage("replace"); }}>Use a different backup</button>
          </div>
        </form> : null}
      {stage === "replace" && !unlocked && <form className="w-form" onSubmit={(event) => { event.preventDefault(); setStage(replaceWith); }}>
        <h1>Replace this wallet?</h1>
        <p className="w-lead">This browser keeps one wallet. {replaceWith === "create" ? "Creating a new one" : "Restoring a different backup"} removes the current wallet from this browser.</p>
        <p className="w-lead">Its funds stay safe on Solana, but you can only open them again with that wallet’s backup file and password.</p>
        <label className="w-check"><input type="checkbox" required /> I have the backup file and password for my current wallet</label>
        <Button type="submit">{replaceWith === "create" ? "Continue to create" : "Continue to restore"}</Button>
        <button type="button" className="w-link" onClick={() => setStage("unlock")}>Keep my current wallet</button>
      </form>}
      {error && <p className="w-error" role="alert">{error}</p>}
    </section>;
  }

  // ---------------------------------------------------------------- app

  const active = Boolean(snapshot?.vault);
  const balance = snapshot ? (snapshot.vault ? snapshot.vault.balance : snapshot.lamports) : null;
  const tokenUsd = (token: TokenHolding) => {
    const unit = token.mint === falqToken.mint ? falqPrice : token.price ?? null;
    return unit === null ? null : Number(token.amount) / 10 ** token.decimals * unit;
  };
  const fiat = (amount: number) => amount.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: amount > 0 && amount < 0.01 ? 6 : 2 });
  const value = balance === null || price === null ? null : fiat(Number(balance) / 1e9 * price + (tokens ?? []).reduce((sum, token) => sum + (tokenUsd(token) ?? 0), 0));
  const solValue = balance === null ? null : usd(balance, price);
  const sendable = (tokens ?? []).filter((token) => token.amount > 0n);
  const selected = asset === "SOL" ? null : (tokens ?? []).find((token) => token.mint === asset) ?? null;
  const minimum = snapshot ? formatSol(snapshot.rent) : "";
  const recent = activity?.filter((item) => item.kind !== "other");

  const activityList = (items: Activity[] | undefined, limit?: number) => !items ? <div className="w-list">{[0, 1, 2].map((i) => <div key={i} className="w-skel w-skel-row" />)}</div>
    : items.length === 0 ? <p className="w-empty">No activity yet. Transfers to and from your wallet appear here.</p>
    : <ul className="w-list">{items.slice(0, limit).map((item) => <li key={item.signature}>
      <a href={transactionUrl(item.signature)} target="_blank" rel="noreferrer" className="w-tx">
        <span className="w-tx-icon" data-kind={item.kind}>{item.kind === "received" ? <ArrowDownLeft size={18} /> : item.kind === "activated" ? <ShieldCheck size={18} /> : <ArrowUpRight size={18} />}</span>
        <span className="w-tx-main">
          <strong>{item.failed && item.kind === "activated" ? "Activation skipped" : item.failed ? "Failed" : item.kind === "received" ? "Received" : item.kind === "sent" ? "Sent" : item.kind === "closed" ? "Sent all" : "Vault activated"}</strong>
          <span>{item.failed && item.kind === "activated" ? "Already active · no funds moved" : item.counterparty && item.kind !== "activated" ? `${item.kind === "received" ? "From" : "To"} ${short(item.counterparty)}` : item.time ? new Date(item.time * 1000).toLocaleDateString() : ""}</span>
        </span>
        {item.kind !== "activated" && <span className="w-tx-amount" data-kind={item.kind}>{item.kind === "received" ? "+" : "−"}{formatUnits(item.amount, item.decimals)} {item.symbol}</span>}
      </a>
    </li>)}</ul>;

  return <section className="w-app">
    <Head><title>Wallet | Falqon</title></Head>
    <h1 className="sr-only">Your wallet</h1>

    <nav className="w-nav" aria-label="Wallet sections">
      <a className="w-home" href="/" aria-label="Falqon home"><img src={brand.wordmark} width={104} height={25} alt="" /></a>
      {TABS.map((item) => <button key={item.id} type="button" aria-current={tab === item.id ? "page" : undefined} onClick={() => selectTab(item.id)}>
        {item.icon}<span>{item.label}</span>
      </button>)}
    </nav>

    <div className="w-main">
      <header className="w-top">
        <div className="w-account">
          <button type="button" className="w-account-pill" onClick={() => setMenu(!menu)} aria-expanded={menu}>
            <span className="w-avatar" aria-hidden="true">W1</span>
            <span><strong>Wallet 1</strong><small>{address ? short(address) : "…"}</small></span>
            <ChevronDown size={16} />
          </button>
          {menu && <div className="w-menu" role="menu">
            <button type="button" role="menuitem" onClick={() => { copy(address); setMenu(false); }}><Copy size={16} /> Copy address</button>
            <button type="button" role="menuitem" onClick={() => { openSheet("receive"); }}><QrCode size={16} /> Show QR code</button>
            <button type="button" role="menuitem" onClick={() => lock()}><LogOut size={16} /> Log out</button>
          </div>}
        </div>
        <span className="w-net"><i /> {deployment.cluster}<a className="w-home-mobile" href="/" aria-label="Falqon home"><img src={brand.mark} width={22} height={21} alt="" /></a></span>
      </header>

      {error && !sheet && <p className="w-error" role="alert">{error}</p>}

      {!deployment.enabled ? <p className="w-empty">This site isn’t connected to a Falqon program. Your keys and backup still work offline.</p> : <div className="w-view" key={tab}>
        {tab === "wallet" && <>
          <div className="w-hero">
            {balance === null ? <><div className="w-skel w-skel-amount" /><div className="w-skel w-skel-line" /></> : <>
              <p className="w-total">{value ?? `${formatSol(balance)} SOL`}</p>
              {value && <p className="w-total-sub">{formatSol(balance)} SOL</p>}
              <p className="w-protect"><ShieldCheck size={14} /> {active ? "Protected by Falcon-512" : "Not activated yet"}</p>
            </>}
          </div>
          <div className="w-actions">
            <button type="button" onClick={() => openSheet("send")} disabled={!active}><span><ArrowUpRight size={20} /></span>Send</button>
            <button type="button" onClick={() => openSheet("receive")}><span><QrCode size={20} /></span>Receive</button>
            {swapPreview
              ? <button type="button" onClick={() => openSheet("swap")}><span><ArrowLeftRight size={20} /></span>Swap</button>
              : <button type="button" onClick={() => copy(address)} disabled={!address}><span><Copy size={20} /></span>Copy</button>}
          </div>
          {snapshot && !active && <div className="w-callout">
            <strong>Add SOL to start</strong>
            <span>Send at least {minimum} SOL to your address. Your vault activates automatically.</span>
            <Button variant="outline" onClick={() => openSheet("receive")}>Show my address</Button>
          </div>}
          <h2 className="w-h2">Tokens</h2>
          {balance === null ? <div className="w-skel w-skel-row" /> : <div className="w-token">
            <img className="w-token-icon" src="/tokens/sol.svg" width={42} height={42} alt="" />
            <span className="w-tx-main"><strong>Solana</strong><span>{formatSol(balance)} SOL</span></span>
            <span className="w-token-value">{solValue ?? "—"}</span>
          </div>}
          {tokens?.filter((token) => token.mint === falqToken.mint || token.amount > 0n).map((token) => <div className="w-token" key={token.mint}>
            {token.icon ? <img className="w-token-icon" src={token.icon} width={42} height={42} alt="" /> : <span className="w-token-icon w-token-blank" aria-hidden="true">{token.symbol.slice(0, 2)}</span>}
            <span className="w-tx-main"><strong>{token.name}</strong><span>{formatUnits(token.amount, token.decimals)} {token.symbol}</span></span>
            <span className="w-token-value">{tokenUsd(token) === null ? "—" : fiat(tokenUsd(token)!)}</span>
          </div>)}
          <div className="w-h2-row"><h2 className="w-h2">Recent activity</h2>{recent && recent.length > 3 && <button type="button" className="w-link" onClick={() => selectTab("activity")}>See all</button>}</div>
          {activityList(recent, 3)}
        </>}

        {tab === "collectibles" && <Collectibles items={nfts} error={nftError} actions={collectibleActions} />}

        {tab === "activity" && <>
          <h2 className="w-h2 w-h2-top">Activity</h2>
          {activityList(recent)}
        </>}

        {tab === "settings" && <div className="w-settings">
          <h2 className="w-h2 w-h2-top">Security</h2>
          <div className="w-group">
            <Row label="Backup" value="Encrypted file" action={<button type="button" className="w-link" onClick={() => encrypted && downloadBackup(encrypted)}><Download size={15} /> Download</button>} />
            <Row label="Auto-lock" value={<span className="w-lock-choice" role="radiogroup" aria-label="Auto-lock after">
              {LOCK_CHOICES.map((minutes) => <button key={minutes} type="button" role="radio" aria-checked={autoLock === minutes} onClick={() => {
                setAutoLock(minutes);
                try { localStorage.setItem(LOCK_KEY, String(minutes)); } catch { /* optional */ }
                touchSession(minutes * 60_000).catch(() => {});
              }}>{minutes === 60 ? "1 h" : `${minutes} min`}</button>)}
            </span>} />
            <Row label="Log out" value="Password needed to open again" action={<button type="button" className="w-link" onClick={() => lock()}><LogOut size={15} /> Log out</button>} />
          </div>
          <h2 className="w-h2">Advanced details</h2>
          <div className="w-group">
            <Row label="Vault address (PDA)" value={address ? short(address, 6) : "…"} mono action={address && <button type="button" className="w-icon-btn" onClick={() => copy(address)} aria-label="Copy vault address"><Copy size={15} /></button>} />
            <Row label="Signature scheme" value="Falcon-512, signed on this device" />
            <Row label="Key fingerprint" value={fingerprint ? short(fingerprint, 8) : "…"} mono />
            <Row label="Vault nonce" value={snapshot?.vault ? snapshot.vault.nonce.toString() : "Not activated"} mono />
            <Row label="Network" value={deployment.cluster} />
          </div>
          <p className="w-note">Keep your backup file and password safe. Only you can authorize transfers, and there is no recovery without them.</p>
        </div>}
      </div>}
    </div>

    {sheet && <div className="w-sheet-backdrop" onClick={(event) => { if (event.target === event.currentTarget && !busy) setSheet(null); }}>
      <div className="w-sheet" role="dialog" aria-modal="true"
        aria-label={sheet === "swap" ? "Swap" : sheet === "receive" ? "Receive" : sheet === "close" ? "Send everything" : `Send ${selected?.symbol ?? "SOL"}`}
        onKeyDown={(event) => {
          if (sheet !== "swap") return;
          if (event.key === "Escape") { event.preventDefault(); setSheet(null); }
          if (event.key !== "Tab") return;
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input"));
          const first = buttons[0], last = buttons.at(-1);
          if (event.shiftKey && event.target === first) { event.preventDefault(); last?.focus(); }
          if (!event.shiftKey && event.target === last) { event.preventDefault(); first?.focus(); }
        }}>
        <div className="w-sheet-head">
          <h2>{sheet === "swap" ? "Swap" : sheet === "receive" ? "Receive" : sheet === "close" ? "Send everything" : progress === "done" ? "Sent" : review ? "Confirm" : `Send ${selected?.symbol ?? "SOL"}`}</h2>
          <button type="button" className="w-icon-btn" onClick={() => setSheet(null)} disabled={busy} aria-label="Close"><X size={18} /></button>
        </div>

        {sheet === "swap" ? <SwapPreview actions={swapActions} disabledReason={!snapshot?.vault ? "Activate your vault to start swapping." : undefined} />
        : sheet === "receive" ? <div className="w-receive">
          {qr ? <img src={qr} width={240} height={240} alt="QR code for your Falqon address" /> : <div className="w-skel w-skel-qr" />}
          <p className="w-mono w-address">{address}</p>
          <Button onClick={() => copy(address)}><Copy size={16} /> Copy address</Button>
          <p className="w-note">Send SOL or SPL tokens on Solana {deployment.cluster.toLowerCase()}. {!active && `Your vault activates once it holds ${minimum} SOL.`}</p>
        </div> : progress ? <div className="w-progress">
          {(["signing", "submitting", "confirming", "done"] as const).map((step, i) => {
            const order = ["signing", "submitting", "confirming", "done"].indexOf(progress);
            return <div key={step} className="w-progress-step" data-state={i < order || progress === "done" ? "done" : i === order ? "active" : undefined}>
              <span>{i < order || progress === "done" ? <Check size={14} /> : i + 1}</span>
              {step === "signing" ? "Signing with Falcon-512 on this device" : step === "submitting" ? "Submitting to Solana" : step === "confirming" ? "Waiting for confirmation" : "Confirmed"}
            </div>;
          })}
          {progress === "done" && <>
            <p className="w-done">{review?.instruction === CLOSE_VAULT ? "Everything was sent and your vault is closed." : `${review?.asset ? formatUnits(review.amount, review.asset.decimals) : formatSol(review?.amount ?? 0n)} ${review?.asset?.symbol ?? "SOL"} sent.`}</p>
            {signature && <a className="w-link" href={transactionUrl(signature)} target="_blank" rel="noreferrer">View transaction <ExternalLink size={13} /></a>}
            <Button onClick={() => setSheet(null)}>Done</Button>
          </>}
          {error && <><p className="w-error" role="alert">{error}</p><Button variant="outline" onClick={() => { setProgress(null); setError(""); }}>Back</Button></>}
        </div> : review ? <div className="w-review">
          <p className="w-review-amount">{review.asset ? formatUnits(review.amount, review.asset.decimals) : formatSol(review.amount)} <span>{review.asset?.symbol ?? "SOL"}</span></p>
          {!review.asset && price !== null && <p className="w-total-sub">{usd(review.amount, price)}</p>}
          <div className="w-group">
            <Row label="To" value={short(review.to, 6)} mono />
            <Row label="Network fee" value={`${formatSol(RELAY_REIMBURSEMENT)} SOL`} />
            {review.createsAccount && <Row label={`Recipient’s ${review.asset?.symbol} account`} value={`${formatSol(review.reimbursement - RELAY_REIMBURSEMENT)} SOL`} />}
            <Row label="Network" value={`Solana ${deployment.cluster.toLowerCase()}`} />
            {review.instruction === CLOSE_VAULT && <Row label="After" value="Vault closes" />}
          </div>
          <p className="w-note">Transfers can’t be reversed. You’ll sign with Falcon-512 on this device.</p>
          {error && <p className="w-error" role="alert">{error}</p>}
          <div className="w-sheet-actions"><Button variant="outline" onClick={() => setReview(null)}>Edit</Button><Button onClick={send} disabled={busy}>Confirm and send</Button></div>
        </div> : <form className="w-form" onSubmit={reviewSend}>
          <label className="w-field"><span>To</span><input required name="to" autoComplete="off" spellCheck={false} placeholder="Solana address" /></label>
          {sheet === "send" && sendable.length > 0 && <div className="w-assets" role="radiogroup" aria-label="Asset">
            {[{ mint: "SOL", symbol: "SOL", icon: "/tokens/sol.svg" }, ...sendable].map((item) => <button key={item.mint} type="button" role="radio" aria-checked={asset === item.mint} onClick={() => setAsset(item.mint)}>
              {item.icon ? <img src={item.icon} width={20} height={20} alt="" /> : null}{item.symbol}
            </button>)}
          </div>}
          {sheet === "send" ? <label className="w-field"><span className="w-field-label">Amount <button type="button" className="w-link" onClick={(event) => {
            const input = event.currentTarget.closest("form")?.querySelector<HTMLInputElement>('input[name="amount"]');
            if (!input) return;
            if (selected) input.value = formatUnits(selected.amount, selected.decimals).replace(/,/g, "");
            else if (snapshot?.vault) input.value = formatSol(snapshot.vault.balance > RELAY_REIMBURSEMENT ? snapshot.vault.balance - RELAY_REIMBURSEMENT : 0n);
          }}>Max</button></span>
            <input name="amount" required inputMode="decimal" autoComplete="off" placeholder={`0.00 ${selected?.symbol ?? "SOL"}`} /></label>
            : <p className="w-note">Sends your full SOL balance, including the vault’s rent reserve, and closes the vault. Send your tokens out first. Deposit again anytime to reopen it.</p>}
          {snapshot?.vault && sheet === "send" && <p className="w-note">Available: {selected ? `${formatUnits(selected.amount, selected.decimals)} ${selected.symbol}` : `${formatSol(snapshot.vault.balance)} SOL`}</p>}
          {error && <p className="w-error" role="alert">{error}</p>}
          <Button type="submit" disabled={busy}>Review</Button>
        </form>}
      </div>
    </div>}

    {toast && <div className="w-toast" role="status"><Check size={16} /> {toast}</div>}
  </section>;
}
