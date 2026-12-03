// Bespoke monochrome diagrams for the architecture sections. Colours come from CSS classes (no inline styles: CSP).
// Each diagram ships a landscape and a portrait composition; CSS shows one per breakpoint, so phones get
// legible 1:1 text instead of a scaled-down or horizontally scrolling figure.

type Variant = "wide" | "tall";

function Markers({ id }: { id: string }) {
  return <defs>
    <marker id={`${id}-strong`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" className="d-fill-strong" /></marker>
    <marker id={`${id}-soft`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" className="d-fill-soft" /></marker>
  </defs>;
}

function Box({ x, y, w, h, title, lines, strong }: { x: number; y: number; w: number; h: number; title: string; lines: string[]; strong?: boolean }) {
  return <g>
    <rect x={x} y={y} width={w} height={h} rx="4" className={strong ? "d-box-strong" : "d-box"} />
    <text x={x + 14} y={y + 24} className="d-title">{title}</text>
    {lines.map((line, i) => <text key={line} x={x + 14} y={y + 46 + i * 17} className="d-mono">{line}</text>)}
  </g>;
}

function Both({ wide, tall }: { wide: React.ReactNode; tall: React.ReactNode }) {
  return <>
    <div className="diagram-wide">{wide}</div>
    <div className="diagram-tall">{tall}</div>
  </>;
}

// ---------------------------------------------------------------- lattice

const LATTICE = {
  wide: {
    w: 600, h: 380, origin: [300, 190], long1: [3, 2], pointIndex: -4,
    targetLabel: [30, 202], targetLeader: [114, 212],
    pointLabel: [30, 294], pointLeader: [95, 279],
    signatureLabel: [182, 264], signatureLeader: [174, 259],
    privateLabel: [373, 205],
  },
  tall: {
    w: 360, h: 380, origin: [180, 202], long1: [2, 2], pointIndex: -3,
    targetLabel: [24, 210], targetLeader: [43, 218],
    pointLabel: [24, 302], pointLeader: [39, 285],
    signatureLabel: [104, 267], signatureLeader: [96, 263],
    privateLabel: [247, 218],
  },
} as const;

function Lattice({ variant }: { variant: Variant }) {
  const {
    w, h, origin, long1: l1, pointIndex, targetLabel, targetLeader, pointLabel, pointLeader,
    signatureLabel, signatureLeader, privateLabel,
  } = LATTICE[variant];
  const b1 = [46, 14];
  const b2 = [16, 44];
  const at = (i: number, j: number) => [origin[0] + i * b1[0] + j * b2[0], origin[1] - (i * b1[1] + j * b2[1])];
  const points: number[][] = [];
  for (let i = -9; i <= 9; i++) for (let j = -7; j <= 7; j++) {
    const [x, y] = at(i, j);
    if (x > 14 && x < w - 14 && y > 14 && y < h - 14) points.push([x, y]);
  }
  const long1 = at(l1[0], l1[1]);
  const long2 = at(-2, 3);
  const lattice = at(pointIndex, 0);
  const target = [lattice[0] + 17, lattice[1] - 15];
  const short1 = at(1, 0);
  const short2 = at(0, 1);
  const id = `lattice-${variant}`;
  return <svg className="diagram lattice-plot" viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Falcon signing as a closest-vector problem" aria-describedby={`${id}-desc`}>
    <desc id={`${id}-desc`}>Dashed arrows indicate the long public basis. Solid arrows from the origin indicate the short private basis. Hashing the salted message produces target c. The signer finds a nearby lattice point v. The short vector from v to c is s.</desc>
    <Markers id={id} />
    {points.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r="2.6" className="d-fill-dim" />)}
    <line x1={origin[0]} y1={origin[1]} x2={long1[0]} y2={long1[1]} className="d-line-soft d-dash" markerEnd={`url(#${id}-soft)`} />
    <line x1={origin[0]} y1={origin[1]} x2={long2[0]} y2={long2[1]} className="d-line-soft d-dash" markerEnd={`url(#${id}-soft)`} />
    <line x1={origin[0]} y1={origin[1]} x2={short1[0]} y2={short1[1]} className="d-line-strong" markerEnd={`url(#${id}-strong)`} />
    <line x1={origin[0]} y1={origin[1]} x2={short2[0]} y2={short2[1]} className="d-line-strong" markerEnd={`url(#${id}-strong)`} />
    <line x1={targetLeader[0]} y1={targetLeader[1]} x2={target[0] - 6} y2={target[1] - 5} className="d-line-soft" />
    <line x1={pointLeader[0]} y1={pointLeader[1]} x2={lattice[0] - 2} y2={lattice[1] + 5} className="d-line-soft" />
    <line x1={signatureLeader[0]} y1={signatureLeader[1]} x2={lattice[0] + 9} y2={lattice[1] - 7} className="d-line-soft" />
    <line x1={privateLabel[0] - 6} y1={privateLabel[1] - 7} x2={short1[0] + 5} y2={short1[1] + 3} className="d-line-soft" />
    <circle cx={origin[0]} cy={origin[1]} r="4" className="d-fill-strong" />
    <circle cx={lattice[0]} cy={lattice[1]} r="5" className="d-fill-strong" />
    <circle cx={target[0]} cy={target[1]} r="7" className="d-ring" />
    <line x1={lattice[0]} y1={lattice[1]} x2={target[0] - 4} y2={target[1] + 3.5} className="d-line-accent" />
    <g className="d-label">
      <text x={origin[0] - 10} y={origin[1] + 22} textAnchor="end">0</text>
      <text x={privateLabel[0]} y={privateLabel[1]}>Private basis</text>
      <text x={long1[0]} y={long1[1] - 12} textAnchor="end">Public basis (from h)</text>
      <text x={targetLabel[0]} y={targetLabel[1]}>c = HashToPoint(r ‖ m)</text>
      <text x={pointLabel[0]} y={pointLabel[1]}>v = nearby lattice point</text>
      <text x={signatureLabel[0]} y={signatureLabel[1]} className="d-label-strong">s = c − v</text>
    </g>
  </svg>;
}

export function LatticeDiagram() {
  return <Both wide={<Lattice variant="wide" />} tall={<Lattice variant="tall" />} />;
}

// ---------------------------------------------------------------- Falcon pipeline

const STAGES = [
  { title: "1  KeyGen (device)", lines: ["sample small f, g", "solve fG − gF = q", "h = g · f⁻¹ mod q", "private: (f, g, F, G)", "public: h → 897 B"] },
  { title: "2  Sign (device)", lines: ["r ← 40 random bytes", "c = HashToPoint(r ‖ m)", "ffSampling with (f,g,F,G)", "s1 + s2·h = c mod q", "send (r, compress(s2))"], strong: true },
  { title: "3  Verify (on-chain)", lines: ["c = HashToPoint(r ‖ m)", "s1 = c − s2·h mod q", "‖(s1, s2)‖² ≤ ⌊β²⌋", "⌊β²⌋ = 34,034,726", "accept / reject"] },
];

function Pipeline({ variant }: { variant: Variant }) {
  const id = `pipe-${variant}`;
  const wide = variant === "wide";
  const note = wide
    ? ["Ring Z_q[x]/(x⁵¹² + 1), q = 12289. Only the holder of the short basis can sample a short (s1, s2).", "The verifier needs only h, so verification is cheap and fully public."]
    : ["Ring Z_q[x]/(x⁵¹² + 1), q = 12289.", "Only the short-basis holder can sample", "a short (s1, s2). Verifying needs only h."];
  return <svg className="diagram" viewBox={`0 0 ${wide ? 760 : 360} ${wide ? 250 : 600}`} role="img" aria-labelledby={`${id}-title ${id}-desc`}>
    <title id={`${id}-title`}>Falcon-512 key generation, signing and verification</title>
    <desc id={`${id}-desc`}>Key generation produces a private NTRU basis and a public polynomial h. Signing hashes the salted message to a point c and samples a short pair s1, s2. Verification recomputes s1 from s2 and h and checks the norm bound.</desc>
    <Markers id={id} />
    {STAGES.map((stage, i) => wide
      ? <Box key={stage.title} x={10 + i * 257} y={20} w={225} h={150} {...stage} />
      : <Box key={stage.title} x={10} y={10 + i * 175} w={340} h={140} {...stage} />)}
    {wide
      ? <>
        <line x1="237" y1="95" x2="263" y2="95" className="d-line-soft" markerEnd={`url(#${id}-soft)`} />
        <line x1="494" y1="95" x2="520" y2="95" className="d-line-soft" markerEnd={`url(#${id}-soft)`} />
      </>
      : <>
        <line x1="180" y1="152" x2="180" y2="181" className="d-line-soft" markerEnd={`url(#${id}-soft)`} />
        <line x1="180" y1="327" x2="180" y2="356" className="d-line-soft" markerEnd={`url(#${id}-soft)`} />
      </>}
    <g className="d-label">{note.map((line, i) => <text key={line} x="10" y={(wide ? 205 : 540) + i * (wide ? 23 : 19)}>{line}</text>)}</g>
  </svg>;
}

export function FalconPipeline() {
  return <Both wide={<Pipeline variant="wide" />} tall={<Pipeline variant="tall" />} />;
}

// ---------------------------------------------------------------- system

const DESC = "On the device, the Falcon key signs a withdrawal intent and an Ed25519 fee payer wraps it in a Solana transaction. On-chain, the Falqon program verifies the Falcon signature against the key bound to the vault address, then advances the nonce and moves SOL from the vault to the recipient. The fee payer has no authority over the vault.";

const BOX = {
  key: { title: "Falcon-512 key", lines: ["private key 1,281 B", "never leaves the device"], strong: true },
  intent: { title: "Intent builder", lines: ["178-byte canonical intent", "sign + local self-check"] },
  backup: { title: "Encrypted backup", lines: ["AES-256-GCM", "PBKDF2-SHA256 × 600,000", "salt 16 B · IV 12 B"] },
  fee: { title: "Fee payer", lines: ["Ed25519 signer", "pays fees only"] },
  tx: { title: "Transaction", lines: ["666 B Falcon sig", "967 of 1,232 B", "Ed25519-signed"] },
  program: { title: "Falqon program", lines: ["rebuild intent", "check nonce + expiry", "verify Falcon-512"], strong: true },
  vault: { title: "Vault PDA", lines: ["seeds: falqon-v1 + H(pk)", "nonce · public key"] },
  recipient: { title: "Recipient", lines: ["receives lamports"] },
};

function SystemWide() {
  const id = "sys-wide";
  return <svg className="diagram" viewBox="0 0 760 440" role="img" aria-labelledby={`${id}-title ${id}-desc`}>
    <title id={`${id}-title`}>Falqon system architecture and trust boundaries</title>
    <desc id={`${id}-desc`}>{DESC}</desc>
    <Markers id={id} />
    <rect x="10" y="30" width="250" height="370" rx="6" className="d-zone" />
    <text x="24" y="22" className="d-kicker">YOUR DEVICE</text>
    <rect x="290" y="30" width="190" height="370" rx="6" className="d-zone" />
    <text x="304" y="22" className="d-kicker">TRANSPORT</text>
    <rect x="510" y="30" width="240" height="370" rx="6" className="d-zone d-zone-strong" />
    <text x="524" y="22" className="d-kicker">ON-CHAIN · FALCON BOUNDARY</text>
    <Box x={30} y={50} w={210} h={92} {...BOX.key} />
    <Box x={30} y={160} w={210} h={92} {...BOX.intent} />
    <Box x={30} y={270} w={210} h={110} {...BOX.backup} />
    <Box x={305} y={160} w={160} h={92} {...BOX.fee} />
    <Box x={305} y={270} w={160} h={110} {...BOX.tx} />
    <Box x={530} y={50} w={200} h={110} {...BOX.program} />
    <Box x={530} y={190} w={200} h={92} {...BOX.vault} />
    <Box x={530} y={310} w={200} h={70} {...BOX.recipient} />
    <line x1="135" y1="142" x2="135" y2="156" className="d-line-strong" markerEnd={`url(#${id}-strong)`} />
    <line x1="240" y1="206" x2="301" y2="206" className="d-line-soft" markerEnd={`url(#${id}-soft)`} />
    <line x1="385" y1="252" x2="385" y2="266" className="d-line-soft" markerEnd={`url(#${id}-soft)`} />
    <path d="M465 325 H498 V105 H526" className="d-line-strong d-path" markerEnd={`url(#${id}-strong)`} />
    <line x1="630" y1="160" x2="630" y2="186" className="d-line-strong" markerEnd={`url(#${id}-strong)`} />
    <line x1="630" y1="282" x2="630" y2="306" className="d-line-strong" markerEnd={`url(#${id}-strong)`} />
    <text x="10" y="430" className="d-label">The fee payer signs the envelope, never the withdrawal. It has no authority over the vault.</text>
  </svg>;
}

function SystemTall() {
  const id = "sys-tall";
  const zone = (y: number, h: number, label: string, strong = false) => <>
    <rect x="10" y={y} width="340" height={h} rx="6" className={strong ? "d-zone d-zone-strong" : "d-zone"} />
    <text x="24" y={y - 8} className="d-kicker">{label}</text>
  </>;
  return <svg className="diagram" viewBox="0 0 360 1096" role="img" aria-labelledby={`${id}-title ${id}-desc`}>
    <title id={`${id}-title`}>Falqon system architecture and trust boundaries</title>
    <desc id={`${id}-desc`}>{DESC}</desc>
    <Markers id={id} />
    {zone(30, 360, "YOUR DEVICE")}
    <Box x={30} y={50} w={300} h={100} {...BOX.backup} />
    <Box x={30} y={170} w={300} h={84} {...BOX.key} />
    <Box x={30} y={284} w={300} h={84} {...BOX.intent} />
    {zone(430, 250, "TRANSPORT")}
    <Box x={30} y={450} w={300} h={84} {...BOX.fee} />
    <Box x={30} y={564} w={300} h={100} {...BOX.tx} />
    {zone(720, 330, "ON-CHAIN · FALCON BOUNDARY", true)}
    <Box x={30} y={740} w={300} h={100} {...BOX.program} />
    <Box x={30} y={862} w={300} h={84} {...BOX.vault} />
    <Box x={30} y={968} w={300} h={64} {...BOX.recipient} />
    <line x1="180" y1="254" x2="180" y2="280" className="d-line-strong" markerEnd={`url(#${id}-strong)`} />
    <line x1="290" y1="368" x2="290" y2="446" className="d-line-soft" markerEnd={`url(#${id}-soft)`} />
    <line x1="180" y1="534" x2="180" y2="560" className="d-line-soft" markerEnd={`url(#${id}-soft)`} />
    <line x1="290" y1="664" x2="290" y2="736" className="d-line-strong" markerEnd={`url(#${id}-strong)`} />
    <line x1="180" y1="840" x2="180" y2="858" className="d-line-strong" markerEnd={`url(#${id}-strong)`} />
    <line x1="180" y1="946" x2="180" y2="964" className="d-line-strong" markerEnd={`url(#${id}-strong)`} />
    <g className="d-label">
      <text x="10" y="1072">The fee payer signs the envelope, never</text>
      <text x="10" y="1090">the withdrawal. It has no vault authority.</text>
    </g>
  </svg>;
}

export function SystemDiagram() {
  return <Both wide={<SystemWide />} tall={<SystemTall />} />;
}
