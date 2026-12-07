import { ArrowLeft, Check, ExternalLink, ImageIcon, Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import { FalconSeal, type SwapPhase } from "./swap-preview";
import { Button } from "./ui/button";

// Collectibles tab: NFTs held by the vault. Metaplex Core assets can be sent with a Falcon-512 signature
// (vault instruction 6); other NFT standards are shown but cannot be moved yet.
export type Collectible = {
  id: string; name: string; image: string | null; collection: string | null; collectionName: string | null;
  standard: string; sendable: boolean;
};
export type CollectibleActions = {
  send: (item: Collectible, to: string, onPhase: (phase: SwapPhase, detail?: string) => void) => Promise<{ explorer: string }>;
  validate: (to: string) => string | null;
  fee: string;
  canSend: boolean;
  /** Why sending is unavailable for a sendable item (e.g. the vault is not active), when canSend is false. */
  blocked?: string;
};

const short = (value: string) => `${value.slice(0, 4)}…${value.slice(-4)}`;

function Art({ item, large }: { item: Collectible; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  return item.image && !failed
    ? <img className={large ? "w-nft-art w-nft-art-lg" : "w-nft-art"} src={item.image} alt="" loading="lazy" onError={() => setFailed(true)} />
    : <span className={large ? "w-nft-art w-nft-art-lg w-nft-blank" : "w-nft-art w-nft-blank"} aria-hidden="true"><ImageIcon size={large ? 40 : 24} /></span>;
}

export function Collectibles({ items, error, actions }: { items: Collectible[] | null; error: string; actions: CollectibleActions }) {
  const [open, setOpen] = useState<Collectible | null>(null);
  const [stage, setStage] = useState<"detail" | "to" | "review" | "working" | "done">("detail");
  const [to, setTo] = useState("");
  const [phase, setPhase] = useState<SwapPhase>("signing");
  const [signatureHex, setSignatureHex] = useState<string>();
  const [explorer, setExplorer] = useState("");
  const [failure, setFailure] = useState("");

  const close = () => { setOpen(null); setStage("detail"); setTo(""); setFailure(""); setExplorer(""); };

  if (open) {
    const item = open;
    const sendable = item.sendable && actions.canSend;
    return <div className="w-nft-detail">
      {stage !== "working" && stage !== "done" && <button type="button" className="w-link w-nft-back" onClick={() => (stage === "detail" ? close() : setStage(stage === "review" ? "to" : "detail"))}>
        <ArrowLeft size={16} /> {stage === "detail" ? "Collectibles" : "Back"}
      </button>}
      {(stage === "detail" || stage === "to" || stage === "review") && <Art item={item} large />}
      {stage === "detail" && <>
        <h2 className="w-nft-title">{item.name}</h2>
        <div className="w-group">
          <div className="w-row"><span>Collection</span><span>{item.collectionName ?? (item.collection ? short(item.collection) : "None")}</span></div>
          <div className="w-row"><span>Standard</span><span>{item.standard}</span></div>
          <div className="w-row"><span>Address</span><span className="w-mono">{short(item.id)}</span></div>
        </div>
        {sendable
          ? <Button onClick={() => setStage("to")}><Send size={16} /> Send</Button>
          : <p className="w-note">{item.sendable ? actions.blocked ?? "Sending collectibles is coming soon." : `Sending this type (${item.standard}) isn’t supported yet. Falqon sends Metaplex Core assets.`}</p>}
      </>}
      {stage === "to" && <form className="w-form" onSubmit={(event: FormEvent) => {
        event.preventDefault();
        const problem = actions.validate(to.trim());
        if (problem) { setFailure(problem); return; }
        setFailure(""); setStage("review");
      }}>
        <h2 className="w-nft-title">Send {item.name}</h2>
        <label className="w-field"><span>To</span><input required value={to} onChange={(e) => setTo(e.target.value)} autoComplete="off" spellCheck={false} placeholder="Solana address" /></label>
        {failure && <p className="w-error" role="alert">{failure}</p>}
        <Button type="submit">Review</Button>
      </form>}
      {stage === "review" && <>
        <h2 className="w-nft-title">Send {item.name}</h2>
        <div className="w-group">
          <div className="w-row"><span>To</span><span className="w-mono">{short(to.trim())}</span></div>
          <div className="w-row"><span>Network fee</span><span>{actions.fee}</span></div>
          <div className="w-row"><span>Signed with</span><span>Falcon-512</span></div>
        </div>
        <p className="w-note">Transfers can’t be reversed. You’ll sign with Falcon-512 on this device.</p>
        {failure && <p className="w-error" role="alert">{failure}</p>}
        <Button onClick={async () => {
          setFailure(""); setStage("working"); setPhase("signing"); setSignatureHex(undefined);
          try {
            const result = await actions.send(item, to.trim(), (next, detail) => { setPhase(next); if (detail) setSignatureHex(detail); });
            setExplorer(result.explorer); setPhase("done"); setStage("done");
          } catch (problem) {
            setFailure(problem instanceof Error ? problem.message : "The transfer did not go through. Nothing was moved."); setStage("review");
          }
        }}>Confirm and send</Button>
      </>}
      {(stage === "working" || stage === "done") && <div className="w-swap-progress">
        <FalconSeal phase={phase} signatureHex={signatureHex} />
        <ol className="w-swap-steps">
          <li data-done={phase !== "signing" || undefined}><span>{phase !== "signing" ? <Check size={13} /> : 1}</span>Signed with Falcon-512 on this device</li>
          <li data-done={phase === "done" || undefined} data-active={(phase === "submitting" || phase === "confirming") || undefined}>
            <span>{phase === "done" ? <Check size={13} /> : 2}</span>{phase === "done" ? `Sent to ${short(to.trim())}` : "Sending…"}
          </li>
        </ol>
        {stage === "done" && <>
          <p className="w-swap-success">Collectible sent</p>
          {explorer && <a className="w-link" href={explorer} target="_blank" rel="noreferrer">View transaction <ExternalLink size={13} /></a>}
          <Button onClick={close}>Done</Button>
        </>}
      </div>}
    </div>;
  }

  if (items === null) return <div className="w-nft-grid" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="w-skel w-nft-skel" />)}</div>;
  if (!items.length) return <div className="w-empty-state">
    <ImageIcon size={28} aria-hidden="true" />
    <h2>No collectibles yet</h2>
    <p>{error || "Falqon supports Metaplex Core. Collectibles sent to your address appear here, and Core assets can be sent on with a Falcon-512 signature."}</p>
  </div>;
  return <div className="w-nft-grid">
    {items.map((item) => <button type="button" key={item.id} className="w-nft-card" onClick={() => { setOpen(item); setStage("detail"); }}>
      <Art item={item} />
      <strong>{item.name}</strong>
      <small>{item.standard === "Metaplex Core" ? "Metaplex Core" : item.collectionName ?? item.standard}</small>
    </button>)}
  </div>;
}
