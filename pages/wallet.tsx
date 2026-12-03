import Head from "next/head";
import { PublicKey } from "@solana/web3.js";
import { ArrowDownLeft, ArrowUpRight, Check, Copy, Download, Eye, EyeOff, LockKeyhole, ShieldCheck, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "../components/ui/button";
import { deployment, transactionUrl } from "../packages/config";
import { decryptBackup, encryptBackup, walletStorage, type WalletSecrets } from "../packages/falcon/backup";
import { loadFalcon, padSignature } from "../packages/falcon";
import { openChain, readVault, vaultIntent, type Chain } from "../packages/sdk/client";
import { CLOSE_VAULT, equalBytes, formatSol, parseSol, RELAY_REIMBURSEMENT, VAULT_SIZE, WITHDRAW_SOL, type VaultInstruction } from "../packages/sdk/protocol";

type Vault = Awaited<ReturnType<typeof readVault>>;
type Snapshot = { chain: Chain; vault: Vault; lamports: bigint; rent: bigint; history: Awaited<ReturnType<Chain["connection"]["getSignaturesForAddress"]>> };
type Review = { to: string; amount: bigint; instruction: VaultInstruction; nonce: bigint };
type Stage = "welcome" | "create" | "restore" | "unlock";

const BACKUP_CHALLENGE = new TextEncoder().encode("Falqon wallet backup verification v1");
const IDLE_MS = 5 * 60_000;
const POLL_MS = 15_000;
const errorText = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Try again.";
const short = (value: string) => `${value.slice(0, 6)}…${value.slice(-6)}`;
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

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
  for (let attempt = 0; attempt < 60; attempt++) {
    const { value: [status] } = await chain.connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
    if (status?.err) throw new Error("The transaction failed on-chain. No funds moved.");
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("Confirmation is taking longer than usual. Check Activity before retrying.");
}

function FileDrop({ name }: { name: string }) {
  const [label, setLabel] = useState("");
  return <label className="drop">
    <Upload size={18} aria-hidden="true" />
    <span>{label || "Choose falqon-backup.json"}</span>
    <input required type="file" name={name} accept="application/json,.json" onChange={(event) => setLabel(event.currentTarget.files?.[0]?.name ?? "")} />
  </label>;
}

function Password({ name = "password", label = "Password", create = false }: { name?: string; label?: string; create?: boolean }) {
  const [shown, setShown] = useState(false);
  return <label className="field">
    <span>{label}</span>
    <span className="field-row">
      <input required name={name} type={shown ? "text" : "password"} minLength={create ? 12 : undefined} maxLength={1024}
        autoComplete={create ? "new-password" : "current-password"} />
      <button type="button" className="field-toggle" onClick={() => setShown(!shown)} aria-label={shown ? "Hide password" : "Show password"}>
        {shown ? <EyeOff size={17} /> : <Eye size={17} />}
      </button>
    </span>
    {create && <small>At least 12 characters. There is no reset: write it down.</small>}
  </label>;
}

export default function Wallet() {
  const secrets = useRef<WalletSecrets | null>(null);
  const pending = useRef(false);
  const generation = useRef(0);
  const activating = useRef(false);
  const [encrypted, setEncrypted] = useState<string | undefined>();
  const [ready, setReady] = useState(false);
  const [stage, setStage] = useState<Stage>("welcome");
  const [unlocked, setUnlocked] = useState(false);
  const [verified, setVerified] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [signature, setSignature] = useState("");
  const [sending, setSending] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [copied, setCopied] = useState(false);
  const [qr, setQr] = useState("");
  const [fingerprint, setFingerprint] = useState("");

  const lock = useCallback(() => {
    generation.current += 1;
    erase(secrets.current);
    secrets.current = null;
    setUnlocked(false);
    setSnapshot(null);
    setReview(null);
    setSending(false);
    setQr("");
    setSignature("");
    setError("");
    setStage("unlock");
    setMessage("Wallet locked.");
  }, []);

  useEffect(() => {
    let alive = true;
    walletStorage().then((value) => { if (alive) { setEncrypted(value); setStage(value ? "unlock" : "welcome"); setReady(true); } })
      .catch((failure: unknown) => { if (alive) { setError(errorText(failure)); setReady(true); } });
    return () => { alive = false; generation.current += 1; erase(secrets.current); };
  }, []);

  useEffect(() => {
    if (!unlocked) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => { clearTimeout(timer); timer = setTimeout(lock, IDLE_MS); };
    reset();
    window.addEventListener("keydown", reset);
    window.addEventListener("pointerdown", reset);
    window.addEventListener("pagehide", lock);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", reset);
      window.removeEventListener("pointerdown", reset);
      window.removeEventListener("pagehide", lock);
    };
  }, [unlocked, lock]);

  const address = snapshot?.chain.vault.toBase58() ?? "";
  useEffect(() => {
    if (!address) return;
    let live = true;
    import("qrcode").then(({ toDataURL }) => toDataURL(address, { width: 200, margin: 2 }))
      .then((value) => { if (live) setQr(value); }).catch(() => {});
    return () => { live = false; };
  }, [address]);

  async function run(operation: (assertActive: () => void) => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    const start = generation.current;
    const assertActive = () => { if (start !== generation.current) throw new Error("The wallet locked before this finished. Unlock it and try again."); };
    setBusy(true);
    setError("");
    setMessage("");
    try { await operation(assertActive); }
    catch (failure) { if (start === generation.current) setError(errorText(failure)); }
    finally { pending.current = false; setBusy(false); }
  }

  const refresh = useCallback(async (chain: Chain) => {
    const [vault, lamports, rent, history] = await Promise.all([
      readVault(chain), chain.connection.getBalance(chain.vault),
      chain.connection.getMinimumBalanceForRentExemption(VAULT_SIZE),
      chain.connection.getSignaturesForAddress(chain.vault, { limit: 8 }),
    ]);
    setSnapshot({ chain, vault, lamports: BigInt(lamports), rent: BigInt(rent), history });
  }, []);

  // Watch for deposits while unlocked; activate the vault automatically once it holds the rent minimum.
  useEffect(() => {
    if (!unlocked || !verified || !snapshot) return;
    const timer = setInterval(() => { refresh(snapshot.chain).catch(() => {}); }, POLL_MS);
    return () => clearInterval(timer);
  }, [unlocked, verified, snapshot, refresh]);

  useEffect(() => {
    if (!snapshot || snapshot.vault || !verified || !secrets.current || activating.current) return;
    if (snapshot.lamports < snapshot.rent) return;
    activating.current = true;
    const publicKey = b64(secrets.current.publicKey);
    run(async (assertActive) => {
      setMessage("Activating your vault…");
      const { signature: value } = await relay({ action: "init", publicKey });
      await confirm(snapshot.chain, value!);
      assertActive();
      setMessage("Your vault is active. Your SOL is now protected by Falcon-512.");
      await refresh(snapshot.chain);
    }).finally(() => { activating.current = false; });
  }, [snapshot, verified, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  async function connect(keys: WalletSecrets, assertActive: () => void) {
    setFingerprint(short([...new Uint8Array(await crypto.subtle.digest("SHA-256", keys.publicKey))].map((b) => b.toString(16).padStart(2, "0")).join("")));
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
        // A restored backup is proven by opening it; an existing local wallet was verified when created.
        setVerified(stage !== "create");
        secrets.current = opened;
        opened = null;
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
        setMessage("Backup verified. Your wallet is ready.");
      } finally { erase(recovered); }
    });
  }

  function reviewSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const everything = form.get("everything") === "on";
    return run(async () => {
      if (!snapshot?.vault) throw new Error("Your vault isn’t active yet.");
      let to: PublicKey;
      try { to = new PublicKey(String(form.get("to") ?? "").trim()); } catch { throw new Error("Enter a valid Solana address."); }
      if (to.equals(snapshot.chain.vault)) throw new Error("That’s your own vault address.");
      const current = await readVault(snapshot.chain);
      if (!current) throw new Error("Your vault isn’t active yet.");
      const amount = everything ? current.total - RELAY_REIMBURSEMENT : parseSol(String(form.get("amount") ?? "").trim());
      if (!everything && amount + RELAY_REIMBURSEMENT > current.balance) throw new Error("Not enough SOL. Leave room for the network fee.");
      if (amount <= 0n) throw new Error("Not enough SOL to send.");
      setReview({ to: to.toBase58(), amount, instruction: everything ? CLOSE_VAULT : WITHDRAW_SOL, nonce: current.nonce });
    });
  }

  function send() {
    const details = review;
    if (!details || !snapshot) return;
    setReview(null);
    return run(async (assertActive) => {
      const keys = secrets.current;
      if (!keys) throw new Error("Unlock the wallet first.");
      const { chain } = snapshot;
      const current = await readVault(chain);
      if (!current || current.nonce !== details.nonce) throw new Error("Your balance changed. Review the transfer again.");
      const { feePayer } = await relay();
      const expires = BigInt(await chain.connection.getSlot("confirmed")) + 150n;
      const request = { amount: details.amount, nonce: current.nonce, expires, reimbursement: RELAY_REIMBURSEMENT };
      const recipient = new PublicKey(details.to);
      const falcon = await loadFalcon();
      assertActive();
      const intent = vaultIntent(chain, recipient, request, current.version, details.instruction);
      const proof = falcon.sign(intent, keys.secretKey);
      if (!falcon.verify(intent, proof, keys.publicKey)) throw new Error("The signature failed a local check, so nothing was sent.");
      if (!feePayer) throw new Error("The network is busy. Try again.");
      setMessage("Sending…");
      const { signature: value } = await relay({
        action: details.instruction === CLOSE_VAULT ? "close" : "withdraw",
        publicKey: b64(keys.publicKey), recipient: details.to,
        amount: request.amount.toString(), nonce: request.nonce.toString(), expires: request.expires.toString(),
        reimbursement: request.reimbursement.toString(), signature: b64(padSignature(proof)),
      });
      setSignature(value!);
      await confirm(chain, value!);
      assertActive();
      setMessage(details.instruction === CLOSE_VAULT ? "Sent everything. Your vault is closed." : `Sent ${formatSol(details.amount)} SOL.`);
      setSending(false);
      await refresh(chain);
    });
  }

  function copy() {
    navigator.clipboard.writeText(address).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }).catch(() => {});
  }

  const status = (error || message) && <p className={error ? "notice-line error" : "notice-line"} role={error ? "alert" : "status"}>
    {error || message}
    {signature && !error && <> <a className="text-link" href={transactionUrl(signature)} target="_blank" rel="noreferrer">View on Explorer</a></>}
  </p>;

  const active = Boolean(snapshot?.vault);
  const shown = snapshot ? (snapshot.vault ? snapshot.vault.balance : snapshot.lamports) : 0n;
  const minimum = snapshot ? formatSol(snapshot.rent) : "";

  return <section className="shell section wallet-app">
    <Head><title>Wallet | Falqon</title></Head>

    {!ready ? <><h1 className="sr-only">Falqon Wallet</h1><p className="notice-line" role="status">Loading…</p></> : !unlocked ? <div className="gate">
      <p className="eyebrow"><span></span> FALQON WALLET</p>
      {stage === "welcome" && <>
        <h1>Your Solana wallet, secured by Falcon-512.</h1>
        <p className="gate-lead">Create a wallet in seconds. Your keys are generated and kept on this device.</p>
        <div className="gate-actions">
          <Button onClick={() => { setError(""); setStage("create"); }}>Create wallet</Button>
          <Button variant="outline" onClick={() => { setError(""); setStage("restore"); }}>Restore from backup</Button>
        </div>
      </>}
      {stage === "create" && <form className="gate-form" onSubmit={open}>
        <h1>Create your wallet</h1>
        <p className="gate-lead">This password encrypts your wallet and its backup file.</p>
        <Password create />
        <Password name="confirm" label="Confirm password" create />
        <Button type="submit" disabled={busy}>{busy ? "Creating…" : "Create wallet"}</Button>
        <button type="button" className="link-button" onClick={() => setStage("welcome")}>Back</button>
      </form>}
      {stage === "restore" && <form className="gate-form" onSubmit={open}>
        <h1>Restore your wallet</h1>
        <p className="gate-lead">Choose your backup file and enter the password you used to create it.</p>
        <FileDrop name="file" />
        <Password />
        <Button type="submit" disabled={busy}>{busy ? "Restoring…" : "Restore wallet"}</Button>
        <button type="button" className="link-button" onClick={() => setStage(encrypted ? "unlock" : "welcome")}>Back</button>
      </form>}
      {stage === "unlock" && <form className="gate-form" onSubmit={open}>
        <h1>Welcome back</h1>
        <p className="gate-lead">Enter your password to unlock this wallet.</p>
        <Password />
        <Button type="submit" disabled={busy}>{busy ? "Unlocking…" : "Unlock"}</Button>
        <button type="button" className="link-button" onClick={() => setStage("restore")}>Use a different backup</button>
      </form>}
      {status}
    </div> : !verified ? <div className="gate">
      <p className="eyebrow"><span></span> ONE LAST STEP</p>
      <h1>Save your backup</h1>
      <p className="gate-lead">Your backup file plus your password is the only way to recover this wallet. Nobody, including Falqon, can reset it.</p>
      <ol className="backup-steps">
        <li data-done={downloaded || undefined}>
          <div><strong>Download your backup</strong><span>Keep it somewhere safe, outside this browser.</span></div>
          <Button variant={downloaded ? "outline" : "primary"} onClick={() => { if (encrypted) { downloadBackup(encrypted); setDownloaded(true); } }}>
            <Download size={16} /> {downloaded ? "Download again" : "Download"}
          </Button>
        </li>
        <li>
          <div><strong>Check that it opens</strong><span>Choose the file you just saved and enter your password.</span></div>
          <form className="gate-form compact" onSubmit={verifyBackup}>
            <FileDrop name="file" />
            <Password />
            <Button type="submit" disabled={busy || !downloaded}>{busy ? "Checking…" : "Check backup"}</Button>
          </form>
        </li>
      </ol>
      {status}
    </div> : <div className="dash">
      <h1 className="sr-only">Your wallet</h1>
      <div className="dash-head">
        <p className="eyebrow"><span></span> FALQON WALLET · {deployment.cluster.toUpperCase()}</p>
        <button type="button" className="link-button" onClick={lock}><LockKeyhole size={15} /> Lock</button>
      </div>

      {!deployment.enabled ? <p className="notice-line">This site isn’t connected to a Falqon program, so balances and transfers are unavailable here. Your keys and backup work offline.</p> : !snapshot ? <p className="notice-line" role="status">Connecting…</p> : <>
        <div className="balance">
          <span>{active ? "Balance" : "Waiting for your first deposit"}</span>
          <strong>{formatSol(shown)} <em>SOL</em></strong>
          {active && <small><ShieldCheck size={14} /> Protected by Falcon-512</small>}
        </div>

        <div className="dash-actions">
          <Button onClick={() => { setSending(true); setReview(null); }} disabled={!active || busy}><ArrowUpRight size={17} /> Send</Button>
          <Button variant="outline" onClick={() => { setSending(false); document.getElementById("receive")?.scrollIntoView({ behavior: "smooth", block: "center" }); }}><ArrowDownLeft size={17} /> Receive</Button>
        </div>

        {status}

        {sending && active && (review ? <div className="sheet">
          <h2>Confirm transfer</h2>
          <dl className="review">
            <dt>To</dt><dd className="mono">{review.to}</dd>
            <dt>Amount</dt><dd>{formatSol(review.amount)} SOL</dd>
            <dt>Network fee</dt><dd>{formatSol(RELAY_REIMBURSEMENT)} SOL</dd>
            {review.instruction === CLOSE_VAULT && <><dt>After</dt><dd>Your vault closes. Deposit again anytime to reopen it.</dd></>}
          </dl>
          <p className="sheet-note">Solana transfers can’t be reversed. Check the address.</p>
          <div className="dash-actions"><Button onClick={send} disabled={busy}>{busy ? "Sending…" : "Confirm and send"}</Button><Button variant="outline" onClick={() => setReview(null)}>Edit</Button></div>
        </div> : <form className="sheet" onSubmit={reviewSend}>
          <h2>Send SOL</h2>
          <label className="field"><span>To</span><input required name="to" autoComplete="off" spellCheck={false} placeholder="Solana address" /></label>
          <label className="field"><span>Amount (SOL)</span><input name="amount" inputMode="decimal" autoComplete="off" placeholder="0.00" /></label>
          <label className="check"><input type="checkbox" name="everything" /> Send everything and close the vault</label>
          <div className="dash-actions"><Button type="submit" disabled={busy}>Review</Button><Button variant="outline" type="button" onClick={() => setSending(false)}>Cancel</Button></div>
        </form>)}

        <div className="receive" id="receive">
          <div>
            <h2>Your address</h2>
            <p className="mono address">{address}</p>
            <div className="dash-actions"><Button variant="outline" onClick={copy}>{copied ? <Check size={16} /> : <Copy size={16} />} {copied ? "Copied" : "Copy address"}</Button></div>
            <p className="sheet-note">
              Send only SOL on Solana {deployment.cluster.toLowerCase()}. {!active && `Your vault activates automatically once it holds at least ${minimum} SOL.`}
            </p>
          </div>
          {qr && <img src={qr} width={200} height={200} alt="QR code for your Falqon address" />}
        </div>

        <div className="activity">
          <h2>Activity</h2>
          {snapshot.history.length ? <ul>{snapshot.history.map((item) => <li key={item.signature}>
            <a href={transactionUrl(item.signature)} target="_blank" rel="noreferrer">{short(item.signature)}</a>
            <span>{item.err ? "Failed" : "Confirmed"}{item.blockTime ? ` · ${new Date(item.blockTime * 1000).toLocaleString()}` : ""}</span>
          </li>)}</ul> : <p className="sheet-note">No activity yet.</p>}
        </div>
      </>}

      <details className="security">
        <summary>Security and backup</summary>
        <dl className="review">
          <dt>Key fingerprint</dt><dd className="mono">{fingerprint}</dd>
          <dt>Signature scheme</dt><dd>Falcon-512, signed on this device</dd>
          <dt>Auto-lock</dt><dd>After 5 minutes of inactivity</dd>
        </dl>
        <Button variant="outline" onClick={() => encrypted && downloadBackup(encrypted)}><Download size={16} /> Download backup again</Button>
      </details>
    </div>}
  </section>;
}
