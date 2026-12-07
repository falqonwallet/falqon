import { ArrowDownUp, Check, ChevronDown, ExternalLink, Search, Settings2, ShieldCheck, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatUnits, parseUnits } from "../packages/sdk/amount";
import { Button } from "./ui/button";

// Simple swap: SOL ↔ one token, one screen, one button. Every swap is signed with Falcon-512 on this device.
export const SOL_MINT = "So11111111111111111111111111111111111111112";
export type SwapToken = { mint: string; symbol: string; name: string; decimals: number; icon?: string | null; price?: number | null };
export const QUICK_TOKENS: SwapToken[] = [
  { mint: SOL_MINT, symbol: "SOL", name: "Solana", decimals: 9, icon: "/tokens/sol.svg" },
  { mint: "Fp2Gh2eG6LzEdmVUhdi9abSSmW3tfMmtgJmJgcj2pump", symbol: "FALQ", name: "Falqon", decimals: 6, icon: "/tokens/falq.png" },
  { mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", name: "USD Coin", decimals: 6, icon: "/api/tokens/icon?src=https%3A%2F%2Fstatic.datapi.jup.ag%2Ftoken-icons%2F6c4e5669d2a438653105399865445682e4a6cb51e19e1e61dc97578cd27bb9b2.webp" },
  { mint: "Dz9mQ9NzkBcCsuGPFJ3r1bS4wgqKMHBPiVuniW8Mbonk", symbol: "USELESS", name: "Useless Coin", decimals: 6, icon: "/api/tokens/icon?src=https%3A%2F%2Fstatic.datapi.jup.ag%2Ftoken-icons%2F126d2391e1015ee211c2b8e1ef02f369e318064ea7fe588f9c14a679e4656d5b.webp" },
  { mint: "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn", symbol: "PUMP", name: "Pump", decimals: 6, icon: "/api/tokens/icon?src=https%3A%2F%2Fstatic.datapi.jup.ag%2Ftoken-icons%2Fe426066c7221bda4e28418128a96a2bf9075656abcc82c2955326acda605feec.webp" },
  { mint: "6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN", symbol: "TRUMP", name: "Official Trump", decimals: 6, icon: "/api/tokens/icon?src=https%3A%2F%2Fstatic.datapi.jup.ag%2Ftoken-icons%2Fe142362a7cf11f8765782343c1de0087c7c046c5a0b0a3ad2c301719858ff769.webp" },
  { mint: "Ai66LHZG9MCzg1WKdawwqduVAXpNDUuV8M3uyq5ppump", symbol: "CATE", name: "Cate", decimals: 6, icon: "/api/tokens/icon?src=https%3A%2F%2Fstatic.datapi.jup.ag%2Ftoken-icons%2Fd14933195c1912474987bb7c583a6e82e6fb6c442787de4e41a3106c88c8df2b.webp" },
  { mint: "5UUH9RTDiSpq6HKS6bp4NdU9PNJpXRXuiw6ShBTBhgH2", symbol: "TROLL", name: "TROLL", decimals: 6, icon: "/api/tokens/icon?src=https%3A%2F%2Fstatic.datapi.jup.ag%2Ftoken-icons%2Fd156878cdc5d1ed967323d5ac73de0c4618d0c7b5d25dffefa5f585a8ab05662.webp" },
];
const SLIPPAGES = [50, 100, 300] as const;
export type SwapSlippage = (typeof SLIPPAGES)[number];

/** What the relayer will build for this vault: exact route, minimum output and the reimbursement the user signs. */
export type PreparedSwap = {
  input: SwapToken; output: SwapToken; amount: bigint; outAmount: bigint; minOut: bigint; reimbursement: bigint;
  costs: { fee: number; wsolRent: number; setup: number }; setupNeeded: boolean; route: unknown; key: string;
};
export type SwapPhase = "signing" | "signed" | "submitting" | "confirming" | "done";
export type SwapActions = {
  prepare: (input: SwapToken, output: SwapToken, amount: bigint, slippage: SwapSlippage, signal: AbortSignal) => Promise<PreparedSwap>;
  authorize: (prepared: PreparedSwap, onPhase: (phase: SwapPhase, detail?: string) => void) => Promise<{ explorer: string; received?: bigint }>;
  balanceOf: (mint: string) => bigint | null;
  search: (query: string) => Promise<SwapToken[]>;
  prices: (mints: string[]) => Promise<Record<string, number | null>>;
};

/** Display amount: large numbers lose their long tails (428,292.79), small ones keep enough digits to be useful. */
const short = (raw: bigint, decimals: number) => {
  const [whole, frac = ""] = formatUnits(raw, decimals).split(".");
  const keep = whole.replace(/,/g, "").length >= 4 ? 2 : whole !== "0" ? 4 : 6;
  const cut = frac.slice(0, keep).replace(/0+$/, "");
  return cut ? `${whole}.${cut}` : whole;
};
const usd = (value: number) => value >= 1 ? `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`
  : value >= 0.01 ? `$${value.toFixed(4)}` : `$${value.toPrecision(3)}`;

function TokenIcon({ token, size = 24 }: { token: SwapToken; size?: number }) {
  const [failed, setFailed] = useState(false);
  const cls = `w-swap-icon${size > 24 ? " w-swap-icon-lg" : ""}`;
  return token.icon && !failed
    ? <img className={cls} src={token.icon} width={size} height={size} alt="" onError={() => setFailed(true)} />
    : <span className={`${cls} w-swap-letter`} aria-hidden="true">{token.symbol.slice(0, 1)}</span>;
}

/** "Lattice seal": an NTRU-style dot lattice that links up while the Falcon-512 signature is made on this device,
 *  then locks. Its states follow the real signing and confirmation steps; static under reduced motion. */
export function FalconSeal({ phase, signatureHex }: { phase: SwapPhase; signatureHex?: string }) {
  const n = 7, gap = 14, size = (n - 1) * gap + 16;
  const dots = Array.from({ length: n * n }, (_, i) => ({ x: 8 + (i % n) * gap, y: 8 + Math.floor(i / n) * gap, i }));
  const edges = dots.flatMap((d) => [[d.i, d.i + 1 + n], [d.i, d.i + n - 1]])
    .filter(([a, b], k) => b < n * n && Math.abs((a % n) - (b % n)) === 1 && (a * 7 + k * 3) % 5 < 2).slice(0, 28);
  const locked = phase !== "signing";
  return <div className="w-seal" data-phase={phase} aria-hidden="true">
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
      {edges.map(([a, b], k) => <line key={k} x1={dots[a].x} y1={dots[a].y} x2={dots[b].x} y2={dots[b].y} style={{ animationDelay: `${k * 28}ms` }} />)}
      {dots.map((d) => <circle key={d.i} cx={d.x} cy={d.y} r={1.6} />)}
      {locked && <g className="w-seal-lock"><circle cx={size / 2} cy={size / 2} r={17} /><path d={`M${size / 2 - 7} ${size / 2}l5 5 9-10`} /></g>}
    </svg>
    <div>
      <strong>{locked ? "Signed with Falcon-512" : "Signing with Falcon-512…"}</strong>
      <span className="w-seal-bytes">{signatureHex ? `${signatureHex.slice(0, 10)}…${signatureHex.slice(-8)}` : "on this device"}</span>
      <span className="w-seal-caption">666-byte post-quantum signature</span>
    </div>
  </div>;
}

function TokenPicker({ actions, exclude, onPick, onClose }: { actions: SwapActions; exclude: string; onPick: (t: SwapToken) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SwapToken[] | null>(null);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    const q = query.trim();
    if (!q) { setResults(null); return; }
    let live = true;
    setLoading(true);
    const t = setTimeout(() => actions.search(q).then((r) => { if (live) setResults(r); }).catch(() => { if (live) setResults([]); }).finally(() => { if (live) setLoading(false); }), 300);
    return () => { live = false; clearTimeout(t); };
  }, [query, actions]);
  // SOL and FALQ come first (QUICK_TOKENS order). Picking SOL flips the swap direction.
  const list = results ?? QUICK_TOKENS;
  const [prices, setPrices] = useState<Record<string, number | null>>({});
  useEffect(() => {
    const missing = list.filter((t) => t.price === undefined && !(t.mint in prices)).map((t) => t.mint);
    if (!missing.length) return;
    let live = true;
    actions.prices(missing).then((p) => { if (live) setPrices((old) => ({ ...old, ...p })); }).catch(() => {});
    return () => { live = false; };
  }, [list, actions]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="w-swap-picker" role="dialog" aria-label="Choose a token">
    <div className="w-swap-picker-head">
      <label className="w-swap-search"><Search size={16} aria-hidden="true" />
        <input ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or paste address" autoComplete="off" spellCheck={false} />
      </label>
      <button type="button" className="w-icon-btn" aria-label="Close" onClick={onClose}><X size={18} /></button>
    </div>
    {!query && <p className="w-swap-picker-label">Popular</p>}
    <ul>
      {list.map((t) => {
        const balance = actions.balanceOf(t.mint);
        return <li key={t.mint}><button type="button" onClick={() => onPick(t)}>
          <TokenIcon token={t} size={32} />
          <span><strong>{t.symbol}{t.mint === exclude && <Check size={14} aria-label="selected" />}</strong><small>{t.name}</small></span>
          <span className="w-swap-pick-side">
            {(() => { const price = t.price ?? prices[t.mint]; return price ? <b>{usd(price)}</b> : null; })()}
            {balance !== null && balance > 0n && <em>{formatUnits(balance, t.decimals)}</em>}
          </span>
        </button></li>;
      })}
      {query && !loading && list.length === 0 && <li className="w-swap-empty">No token found.</li>}
      {loading && <li className="w-swap-empty">Searching…</li>}
    </ul>
  </div>;
}

export function SwapPreview({ actions, disabledReason }: { actions?: SwapActions; disabledReason?: string }) {
  const [token, setToken] = useState<SwapToken>(QUICK_TOKENS[1]);
  const [buying, setBuying] = useState(true); // true: SOL → token
  const [amount, setAmount] = useState("");
  const [slippage, setSlippage] = useState<SwapSlippage>(100);
  const [showSlippage, setShowSlippage] = useState(false);
  const [details, setDetails] = useState(false);
  const [picking, setPicking] = useState(false);
  const [quote, setQuote] = useState<{ key: string; prepared?: PreparedSwap; error?: string } | null>(null);
  const [stage, setStage] = useState<"form" | "working" | "done">("form");
  const [phase, setPhase] = useState<SwapPhase>("signing");
  const [signatureHex, setSignatureHex] = useState<string>();
  const [result, setResult] = useState<{ explorer: string } | null>(null);
  const [failure, setFailure] = useState("");
  const [setupHint, setSetupHint] = useState(false);
  const sol = QUICK_TOKENS[0];
  const input = buying ? sol : token;
  const output = buying ? token : sol;
  const balance = actions?.balanceOf(input.mint) ?? null;

  let raw = 0n;
  let amountError = "";
  if (amount && !/^0*(?:\.0*)?$/.test(amount)) {
    try { raw = parseUnits(amount, input.decimals); } catch (error) { amountError = error instanceof Error ? error.message : "Enter a valid amount."; }
  }
  const tooMuch = balance !== null && raw > balance;
  const key = `${input.mint}:${output.mint}:${raw}:${slippage}`;
  const prepared = quote?.key === key ? quote.prepared : undefined;
  const quoteError = quote?.key === key ? quote.error : undefined;

  useEffect(() => {
    if (!actions || raw <= 0n || tooMuch || stage !== "form") return;
    const cancel = new AbortController();
    const timer = setTimeout(() => {
      actions.prepare(input, output, raw, slippage, cancel.signal)
        .then((p) => setQuote({ key, prepared: p }))
        .catch((error) => { if (!cancel.signal.aborted) setQuote({ key, error: error instanceof Error ? error.message : "Could not get a price." }); });
    }, 400);
    const refresh = setInterval(() => setQuote((q) => (q?.key === key ? null : q)), 20_000);
    return () => { clearTimeout(timer); clearInterval(refresh); cancel.abort(); };
  }, [actions, key, raw, slippage, stage, tooMuch]); // eslint-disable-line react-hooks/exhaustive-deps

  const rate = useMemo(() => {
    if (!prepared || prepared.amount === 0n) return "";
    const perOne = Number(prepared.outAmount) / 10 ** output.decimals / (Number(prepared.amount) / 10 ** input.decimals);
    return `1 ${input.symbol} ≈ ${perOne >= 1 ? perOne.toLocaleString("en-US", { maximumFractionDigits: 2 }) : perOne.toPrecision(4)} ${output.symbol}`;
  }, [prepared, input, output]);
  const fee = prepared ? prepared.costs.fee + prepared.costs.setup : 0;

  if (!actions) {
    return <div className="w-swap"><p className="w-note">{disabledReason ?? "Swaps will be available soon."}</p></div>;
  }

  if (stage !== "form") {
    return <div className="w-swap w-swap-progress">
      <FalconSeal phase={phase} signatureHex={signatureHex} />
      <ol className="w-swap-steps">
        <li data-done={phase !== "signing" || undefined}><span>{phase !== "signing" ? <Check size={13} /> : 1}</span>Signed with Falcon-512 on this device</li>
        <li data-done={phase === "done" || undefined} data-active={(phase === "submitting" || phase === "confirming") || undefined}>
          <span>{phase === "done" ? <Check size={13} /> : 2}</span>
          <div>{phase === "done" ? `Swapped to ${output.symbol}` : `Swapping to ${output.symbol}…`}
            {phase !== "done" && setupHint && <small>First swap with this token takes a little longer (one-time setup).</small>}</div>
        </li>
      </ol>
      {stage === "done" && result && <>
        <p className="w-swap-success">Swap complete</p>
        <a className="w-link" href={result.explorer} target="_blank" rel="noreferrer">View transaction <ExternalLink size={13} /></a>
        <Button onClick={() => { setStage("form"); setAmount(""); setQuote(null); setResult(null); }}>Done</Button>
      </>}
    </div>;
  }

  return <div className="w-swap">
    {picking && <TokenPicker actions={actions} exclude={token.mint} onClose={() => setPicking(false)} onPick={(t) => {
      // Swaps are SOL <-> token: choosing SOL flips the direction and keeps the current token on the other side.
      if (t.mint === SOL_MINT) setBuying((v) => !v); else setToken(t);
      setPicking(false); setAmount(""); setQuote(null); setFailure("");
    }} />}
    <div className="w-swap-top">
      <button type="button" className="w-icon-btn" aria-label="Slippage settings" aria-expanded={showSlippage} onClick={() => setShowSlippage((v) => !v)}><Settings2 size={17} /></button>
    </div>
    {showSlippage && <div className="w-swap-slippage" role="group" aria-label="Slippage limit">
      <span>Max slippage</span>
      {SLIPPAGES.map((option) => <button key={option} type="button" aria-pressed={option === slippage} onClick={() => setSlippage(option)}>{option / 100}%</button>)}
    </div>}
    <div className="w-swap-legs">
      <div className="w-swap-leg">
        <span className="w-swap-label">You pay</span>
        <div className="w-swap-value">
          <input inputMode="decimal" autoComplete="off" placeholder="0" maxLength={30} value={amount} aria-label={`Amount of ${input.symbol}`}
            onChange={(e) => { setAmount(e.target.value.replace(",", ".")); setFailure(""); }} />
          {buying ? <span className="w-swap-pill"><TokenIcon token={sol} />SOL</span>
            : <button type="button" className="w-swap-pill" onClick={() => setPicking(true)}><TokenIcon token={token} />{token.symbol}<ChevronDown size={15} /></button>}
        </div>
        {balance !== null && <div className="w-swap-balance"><span>Balance {formatUnits(balance, input.decimals)}</span>
          {balance > 0n && <button type="button" onClick={() => setAmount(formatUnits(balance, input.decimals).replace(/,/g, ""))}>Max</button>}</div>}
      </div>
      <button type="button" className="w-icon-btn w-swap-direction" aria-label="Switch direction" onClick={() => { setBuying((v) => !v); setAmount(""); setQuote(null); }}><ArrowDownUp size={18} /></button>
      <div className="w-swap-leg">
        <span className="w-swap-label">You receive</span>
        <div className="w-swap-value">
          <output aria-live="polite">{prepared ? short(prepared.outAmount, output.decimals) : raw > 0n && !quoteError && !tooMuch ? "…" : "0"}</output>
          {buying ? <button type="button" className="w-swap-pill" onClick={() => setPicking(true)}><TokenIcon token={token} />{token.symbol}<ChevronDown size={15} /></button>
            : <span className="w-swap-pill"><TokenIcon token={sol} />SOL</span>}
        </div>
      </div>
    </div>

    {prepared && <button type="button" className="w-swap-rate" aria-expanded={details} onClick={() => setDetails((v) => !v)}>
      <span>{rate}</span><span>Fee ≈ {formatUnits(BigInt(fee), 9)} SOL <ChevronDown size={14} /></span>
    </button>}
    {prepared && details && <div className="w-swap-details">
      <div className="w-swap-row"><span>Minimum received</span><strong>{short(prepared.minOut, output.decimals)} {output.symbol}</strong></div>
      <div className="w-swap-row"><span>Max slippage</span><strong>{slippage / 100}%</strong></div>
      {prepared.setupNeeded && <div className="w-swap-row"><span>Includes one-time setup</span><strong>{formatUnits(BigInt(prepared.costs.setup), 9)} SOL</strong></div>}
      <div className="w-swap-row"><span>Route</span><strong>Jupiter</strong></div>
    </div>}

    {(amountError || quoteError || failure) && <p className="w-error" role="alert">{amountError || failure || quoteError}</p>}
    <Button disabled={!prepared || tooMuch || Boolean(amountError)} onClick={async () => {
      if (!prepared) return;
      setFailure(""); setStage("working"); setPhase("signing"); setSignatureHex(undefined); setSetupHint(prepared.setupNeeded);
      try {
        setResult(await actions.authorize(prepared, (next, detail) => { setPhase(next); if (detail) setSignatureHex(detail); }));
        setPhase("done"); setStage("done");
      } catch (error) {
        setFailure(error instanceof Error ? error.message : "The swap did not go through. Nothing was moved."); setStage("form"); setQuote(null);
      }
    }}>{tooMuch ? `Not enough ${input.symbol}` : raw > 0n && !prepared && !quoteError ? "Getting price…" : "Swap"}</Button>
    <p className="w-swap-badge"><ShieldCheck size={14} aria-hidden="true" /> Protected by Falcon-512</p>
  </div>;
}
