import { ArrowDownUp, Check, ExternalLink, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatUnits, parseUnits } from "../packages/sdk/amount";
import { swapPairs, swapSlippageOptions, type SwapDirection, type SwapQuote, type SwapSlippage } from "../packages/swap-preview";
import { Button } from "./ui/button";

type QuoteState = { key: string } & (
  { status: "ready"; quote: SwapQuote } | { status: "expired" } | { status: "error"; message: string }
);

/** What the relayer will actually build for this vault: the exact route, minimum output and signed reimbursement. */
export type PreparedSwap = {
  direction: SwapDirection; amount: bigint; minOut: bigint; outAmount: bigint; reimbursement: bigint;
  costs: { fee: number; wsolRent: number; setup: number }; setupNeeded: boolean; route: unknown;
};
export type SwapPhase = "signing" | "signed" | "submitting" | "confirming" | "done";
export type SwapActions = {
  prepare: (direction: SwapDirection, amount: bigint, slippage: SwapSlippage) => Promise<PreparedSwap>;
  authorize: (prepared: PreparedSwap, onPhase: (phase: SwapPhase, detail?: string) => void) => Promise<{ explorer: string }>;
};

/** "Lattice seal": an NTRU-style dot lattice that links up while the Falcon-512 signature is made on this device,
 *  then locks into a seal. Its states follow the real signing and confirmation steps; static under reduced motion. */
function FalconSeal({ phase, signatureHex }: { phase: SwapPhase; signatureHex?: string }) {
  const n = 7, gap = 14, size = (n - 1) * gap + 16;
  const dots = Array.from({ length: n * n }, (_, i) => ({ x: 8 + (i % n) * gap, y: 8 + Math.floor(i / n) * gap, i }));
  // A fixed pseudo-random set of lattice edges (short vectors), drawn in order as the signature forms.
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

function Token({ token }: { token: (typeof swapPairs)[SwapDirection]["input"] }) {
  return <span className="w-swap-token"><img src={token.icon} width={24} height={24} alt="" />{token.symbol}</span>;
}

export function SwapPreview({ solBalance, falqBalance, actions }: { solBalance: bigint | null; falqBalance: bigint | null; actions?: SwapActions }) {
  const [stage, setStage] = useState<"quote" | "review" | "working" | "done">("quote");
  const [prepared, setPrepared] = useState<PreparedSwap | null>(null);
  const [phase, setPhase] = useState<SwapPhase>("signing");
  const [signatureHex, setSignatureHex] = useState<string>();
  const [explorer, setExplorer] = useState("");
  const [failure, setFailure] = useState("");
  const [working, setWorking] = useState(false);
  const [direction, setDirection] = useState<SwapDirection>("sol-falq");
  const [amount, setAmount] = useState("");
  const [slippage, setSlippage] = useState<SwapSlippage>(100);
  const [request, setRequest] = useState(0);
  const [result, setResult] = useState<QuoteState | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { input, output } = swapPairs[direction];
  const balance = direction === "sol-falq" ? solBalance : falqBalance;
  let rawAmount = "";
  let amountError = "";
  if (amount && !/^0*(?:\.0*)?$/.test(amount)) {
    try { rawAmount = parseUnits(amount, input.decimals).toString(); }
    catch (error) { amountError = error instanceof Error ? error.message : "Enter a valid amount."; }
  }
  const key = `${direction}:${amount}:${slippage}:${request}`;
  const current = result?.key === key ? result : null;
  const quote = current?.status === "ready" ? current.quote : null;

  useEffect(() => {
    if (!rawAmount) return;
    const cancel = new AbortController();
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const debounce = setTimeout(async () => {
      const params = new URLSearchParams({ direction, amount: rawAmount, slippage: String(slippage) });
      try {
        const response = await fetch(`/api/swap/quote?${params}`, { signal: cancel.signal, cache: "no-store" });
        const data = await response.json() as SwapQuote & { error?: string };
        if (!response.ok) throw new Error(data.error ?? "Could not load a quote.");
        if (cancel.signal.aborted) return;
        setResult({ key, status: "ready", quote: data });
        expiry = setTimeout(() => setResult({ key, status: "expired" }), 20_000);
      } catch (error) {
        if (!cancel.signal.aborted) {
          setResult({ key, status: "error", message: error instanceof Error ? error.message : "Could not load a quote." });
        }
      }
    }, 350);
    return () => { clearTimeout(debounce); clearTimeout(expiry); cancel.abort(); };
  }, [direction, key, rawAmount, slippage]);

  useEffect(() => {
    const dialog = inputRef.current?.closest('[role="dialog"]');
    const trigger = document.activeElement;
    dialog?.querySelector<HTMLElement>('button[aria-label="Close"]')?.focus();
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  const refresh = () => setRequest((value) => value + 1);
  const switchDirection = () => {
    setDirection(direction === "sol-falq" ? "falq-sol" : "sol-falq");
    setAmount("");
    setResult(null);
  };
  const status = current?.status === "expired" ? "Quote expired."
    : current?.status === "error" ? current.message
    : quote ? "Live quote via Jupiter" : rawAmount ? "Getting quote…" : "Enter an amount for a live quote.";

  return <div className="w-swap">
    <div className="w-swap-legs">
      <div className="w-swap-leg">
        <label htmlFor="swap-amount">You pay</label>
        <div className="w-swap-value">
          <input ref={inputRef} id="swap-amount" autoComplete="off" inputMode="decimal" maxLength={30} placeholder="0.00" value={amount}
            aria-invalid={Boolean(amountError)} aria-describedby={amountError ? "swap-amount-error" : undefined}
            onChange={(event) => {
              const nextAmount = event.target.value.replace(",", ".");
              if (nextAmount === amount) return;
              setAmount(nextAmount);
              setResult(null);
            }} />
          <Token token={input} />
        </div>
        {balance !== null && <p className="w-swap-balance">Balance {formatUnits(balance, input.decimals)} {input.symbol}</p>}
      </div>
      <button type="button" className="w-icon-btn w-swap-direction" onClick={switchDirection} aria-label="Reverse swap direction"><ArrowDownUp size={18} /></button>
      <div className="w-swap-leg">
        <span>You receive <span className="w-swap-estimate">estimated</span></span>
        <div className="w-swap-value">
          <output aria-label="Estimated amount received" aria-live="polite">{quote ? formatUnits(BigInt(quote.outAmount), output.decimals) : "—"}</output>
          <Token token={output} />
        </div>
      </div>
    </div>
    {amountError && <p className="w-error" id="swap-amount-error">{amountError}</p>}

    <div className="w-swap-details">
      <div className="w-swap-row">
        <span>Slippage limit</span>
        <div className="w-swap-slippage" role="group" aria-label="Slippage limit">
          {swapSlippageOptions.map((option) => <button key={option} type="button" onClick={() => {
            if (option === slippage) return;
            setSlippage(option);
            setResult(null);
          }} aria-pressed={option === slippage}>{option / 100}%</button>)}
        </div>
      </div>
      <div className="w-swap-row"><span>Minimum received</span><strong>{quote ? `${formatUnits(BigInt(quote.minOut), output.decimals)} ${output.symbol}` : "—"}</strong></div>
    </div>
    <div className="w-swap-status">
      <p className="w-note" role="status">{status}</p>
      {rawAmount && <button type="button" className="w-icon-btn" aria-label="Refresh swap quote" onClick={refresh}><RefreshCw size={15} /></button>}
    </div>
    {failure && <p className="w-error" role="alert">{failure}</p>}
    {!actions ? <>
      <Button disabled aria-describedby="swap-preview-note">Swap</Button>
      <p className="w-note w-swap-note" id="swap-preview-note">Quote preview. Trading will be available when Falcon-authorized swaps are enabled.</p>
    </> : stage === "quote" ? <Button disabled={!quote || working || Boolean(amountError) || (balance !== null && rawAmount !== "" && BigInt(rawAmount) > balance)} onClick={async () => {
      setFailure(""); setWorking(true);
      try { setPrepared(await actions.prepare(direction, BigInt(rawAmount), slippage)); setStage("review"); }
      catch (error) { setFailure(error instanceof Error ? error.message : "Could not prepare this swap."); }
      finally { setWorking(false); }
    }}>{working ? "Preparing…" : balance !== null && rawAmount !== "" && BigInt(rawAmount) > balance ? `Not enough ${input.symbol}` : "Review swap"}</Button>
    : stage === "review" && prepared ? <div className="w-swap-review">
      <div className="w-swap-row"><span>You pay</span><strong>{formatUnits(prepared.amount, input.decimals)} {input.symbol}</strong></div>
      <div className="w-swap-row"><span>Minimum received</span><strong>{formatUnits(prepared.minOut, output.decimals)} {output.symbol}</strong></div>
      <div className="w-swap-row"><span>Network fee</span><strong>{formatUnits(BigInt(prepared.costs.fee), 9)} SOL</strong></div>
      {prepared.setupNeeded && <div className="w-swap-row"><span>One-time swap setup</span><strong>{formatUnits(BigInt(prepared.costs.setup), 9)} SOL</strong></div>}
      <div className="w-swap-row"><span>Temporary SOL account <small>returned after the swap</small></span><strong>{formatUnits(BigInt(prepared.costs.wsolRent), 9)} SOL</strong></div>
      <p className="w-note">You sign the exact route, amount and minimum with Falcon-512. If the swap would give you less, it does not happen.</p>
      <div className="w-swap-actions">
        <Button variant="outline" onClick={() => { setStage("quote"); setPrepared(null); }}>Back</Button>
        <Button onClick={async () => {
          setFailure(""); setStage("working"); setPhase("signing"); setSignatureHex(undefined);
          try {
            const result = await actions.authorize(prepared, (next, detail) => { setPhase(next); if (detail) setSignatureHex(detail); });
            setExplorer(result.explorer); setPhase("done"); setStage("done");
          } catch (error) {
            setFailure(error instanceof Error ? error.message : "The swap did not go through. Nothing was moved."); setStage("review");
          }
        }}>Authorize with Falcon-512</Button>
      </div>
    </div>
    : <div className="w-swap-progress">
      <FalconSeal phase={phase} signatureHex={signatureHex} />
      <ol className="w-swap-steps">
        {([["signed", "Signed with Falcon-512 on this device"], ["confirming", "Authorized by your vault on Solana"], ["done", `Swap executed · at least ${prepared ? formatUnits(prepared.minOut, output.decimals) : ""} ${output.symbol}`]] as const)
          .map(([step, label], i) => {
            const order = ["signing", "signed", "submitting", "confirming", "done"];
            const reached = order.indexOf(phase) >= order.indexOf(step) + (step === "confirming" ? 1 : 0);
            return <li key={step} data-done={reached || undefined}><span>{reached ? <Check size={13} /> : i + 1}</span>{label}</li>;
          })}
      </ol>
      {stage === "done" && <>
        <a className="w-link" href={explorer} target="_blank" rel="noreferrer">View transaction <ExternalLink size={13} /></a>
        <Button onClick={() => { setStage("quote"); setPrepared(null); setAmount(""); setResult(null); }}>New swap</Button>
      </>}
    </div>}
  </div>;
}
