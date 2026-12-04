import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, Easing, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";

const BG = "#090909";
const WHITE = "#fafafa";
const MUTED = "#a3a3a3";
const LINE = "#303030";
const MONO = "'IBM Plex Mono', monospace";
const HEADING = "'Space Grotesk', sans-serif";
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

function useLayout() {
  const { width, height, fps } = useVideoConfig();
  return { width, height, fps, portrait: height > width };
}

function reveal(frame: number, start = 0, duration = 22) {
  return interpolate(frame, [start, start + duration], [0, 1], { ...clamp, easing: Easing.bezier(0.22, 1, 0.36, 1) });
}

function Kicker({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ color: MUTED, font: `400 20px ${MONO}`, letterSpacing: 2.4, textTransform: "uppercase", ...style }}>{children}</div>;
}

function Title({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  const { portrait } = useLayout();
  return <h1 style={{ margin: 0, font: `600 ${portrait ? 76 : 104}px/0.98 ${HEADING}`, letterSpacing: portrait ? -3.8 : -5.5, textWrap: "balance", ...style }}>{children}</h1>;
}

function Scene({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <AbsoluteFill style={{ background: BG, overflow: "hidden", ...style }}>{children}</AbsoluteFill>;
}

function Entrance({ children, at = 0, style }: { children: ReactNode; at?: number; style?: CSSProperties }) {
  const frame = useCurrentFrame();
  const value = reveal(frame, at);
  return <div style={{ opacity: value, transform: `translateY(${(1 - value) * 42}px)`, ...style }}>{children}</div>;
}

function Capture({ name, position = "center", cover = true, style }: { name: string; position?: string; cover?: boolean; style?: CSSProperties }) {
  const frame = useCurrentFrame();
  const { portrait } = useLayout();
  const format = portrait ? "portrait" : "landscape";
  const scale = interpolate(frame, [0, 180], [1.015, 1.115], clamp);
  return <Img src={staticFile(`captures/${format}-${name}.png`)} style={{ width: "100%", height: "100%", objectFit: cover ? "cover" : "contain", objectPosition: position, transform: `scale(${scale})`, ...style }} />;
}

function CornerMarks({ inset = 34 }: { inset?: number }) {
  return <svg style={{ position: "absolute", inset, width: `calc(100% - ${inset * 2}px)`, height: `calc(100% - ${inset * 2}px)`, pointerEvents: "none" }}>
    <path d={`M0 42V0H42 M${1920 - inset * 2 - 42} 0H${1920 - inset * 2}V42`} fill="none" stroke="#555" />
  </svg>;
}

function KeyGlyph({ cracked }: { cracked: number }) {
  const fragments = [
    "M18 12h152v42H66v40h84v42H66v68H18z",
    "M178 12h72v42h-72z",
    "M158 94h64v42h-64z",
  ];
  return <svg viewBox="0 0 270 220" style={{ width: "100%", overflow: "visible" }}>
    <defs><pattern id="key-lines" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M0 8L8 0" stroke="#555" strokeWidth="1" /></pattern></defs>
    {fragments.map((path, index) => <g key={path} style={{ transform: `translate(${cracked * (index - 1) * 28}px, ${cracked * index * 19}px) rotate(${cracked * (index - 1) * 7}deg)`, transformOrigin: "center" }}>
      <path d={path} fill={index === 1 ? "#fafafa" : "url(#key-lines)"} stroke="#fafafa" strokeWidth="2" />
    </g>)}
    <path d="M2 108H264" stroke={WHITE} strokeWidth={2} strokeDasharray="5 8" opacity={cracked} />
  </svg>;
}

export function ThreatScene() {
  const frame = useCurrentFrame();
  const { portrait } = useLayout();
  const crack = reveal(frame, 64, 12);
  return <Scene>
    <div style={{ position: "absolute", left: portrait ? 54 : 90, top: portrait ? 306 : 175, width: portrait ? 972 : 1110 }}>
      <Entrance><Kicker>THE LONG-TERM KEY RISK</Kicker></Entrance>
      <Entrance at={8}><Title style={{ marginTop: 28 }}>What if a quantum<br />computer could break<br />your key?</Title></Entrance>
      <Entrance at={24}><p style={{ maxWidth: portrait ? 850 : 950, color: MUTED, font: `400 ${portrait ? 30 : 26}px/1.5 Manrope`, marginTop: 34 }}>Ed25519 · elliptic curve · broken by Shor's algorithm<br />on a large quantum computer</p></Entrance>
    </div>
    <div style={{ position: "absolute", width: portrait ? 510 : 470, right: portrait ? 285 : 130, top: portrait ? 1130 : 330, opacity: 1 - crack * 0.25 }}><KeyGlyph cracked={crack} /></div>
    <div style={{ position: "absolute", right: portrait ? 56 : 90, top: portrait ? 1050 : 230, color: MUTED, font: `400 20px ${MONO}` }}>32 B PUBLIC KEY / 64 B SIGNATURE</div>
  </Scene>;
}

function ByteGrid({ count, columns, frame, delay = 0 }: { count: number; columns: number; frame: number; delay?: number }) {
  const shown = Math.floor(reveal(frame, delay, 45) * count);
  const { portrait } = useLayout();
  return <div style={{ display: "grid", gridTemplateColumns: `repeat(${columns}, 1fr)`, gap: 3, width: "100%" }}>
    {Array.from({ length: count }, (_, index) => <i key={index} style={{ display: "block", aspectRatio: !portrait && count > 64 ? 1.36 : 1, background: index < shown ? (index % 11 === 0 ? WHITE : "#8d8d8d") : "#1d1d1d" }} />)}
  </div>;
}

export function ByteScene() {
  const frame = useCurrentFrame();
  const { portrait } = useLayout();
  const panels = [
    { label: "CONVENTIONAL", name: "Ed25519", key: "32 B key", sig: "64 B signature", count: 64, columns: 16 },
    { label: "POST-QUANTUM", name: "Falcon-512", key: "897 B key", sig: "~666 B signature", count: 666, columns: 37 },
  ];
  return <Scene style={{ padding: portrait ? "300px 54px 430px" : "160px 90px 150px" }}>
    <Kicker>AUTHORIZATION, REWRITTEN</Kicker>
    <Title style={{ fontSize: portrait ? 70 : 82, margin: "22px 0 52px" }}>Different math.<br />A different attack surface.</Title>
    <div style={{ display: "grid", gridTemplateColumns: portrait ? "1fr" : "1fr 1fr", gap: portrait ? 28 : 30 }}>
      {panels.map((panel, index) => <div key={panel.name} style={{ border: `1px solid ${index ? "#777" : LINE}`, background: index ? "#111" : "#0d0d0d", padding: portrait ? 30 : 34, transform: `translateX(${(1 - reveal(frame, index * 12)) * (index ? 80 : -80)}px)` }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}><Kicker>{panel.label}</Kicker><span style={{ font: `400 18px ${MONO}`, color: MUTED }}>0{index + 1}</span></div>
        <h2 style={{ font: `600 ${portrait ? 48 : 52}px ${HEADING}`, letterSpacing: -2, margin: "12px 0 24px" }}>{panel.name}</h2>
        <ByteGrid count={panel.count} columns={panel.columns} frame={frame} delay={index * 12} />
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 24, font: `400 ${portrait ? 24 : 22}px ${MONO}` }}><span>{panel.key}</span><strong>{panel.sig}</strong></div>
      </div>)}
    </div>
  </Scene>;
}

export function ArchitectureScene({ mode }: { mode: "shor" | "vault" | "compare" }) {
  const frame = useCurrentFrame();
  const { portrait } = useLayout();
  if (mode === "shor") return <Scene style={{ padding: portrait ? "320px 54px" : "190px 90px" }}>
    <Kicker>ELLIPTIC-CURVE DISCRETE LOG</Kicker>
    <Title style={{ marginTop: 24 }}>Shor's algorithm<br />changes the assumption.</Title>
    <div style={{ display: "flex", flexDirection: portrait ? "column" : "row", alignItems: "center", gap: 28, marginTop: portrait ? 100 : 100 }}>
      {["PUBLIC KEY", "PRIVATE KEY", "VALID SIGNATURE"].map((label, index) => <div key={label} style={{ display: "contents" }}>
        <Entrance at={index * 14} style={{ border: `1px solid ${index === 0 ? WHITE : LINE}`, padding: portrait ? "34px 42px" : "36px", minWidth: portrait ? 700 : 310, textAlign: "center" }}>
          <span style={{ font: `400 ${portrait ? 28 : 24}px ${MONO}`, textDecoration: index > 0 && frame > 50 ? "line-through" : "none" }}>{label}</span>
        </Entrance>
        {index < 2 && <span style={{ color: MUTED, font: `400 44px ${MONO}`, transform: portrait ? "rotate(90deg)" : undefined }}>→</span>}
      </div>)}
    </div>
    <Entrance at={45}><p style={{ color: MUTED, font: `400 ${portrait ? 30 : 26}px/1.5 Manrope`, marginTop: 62 }}>A future risk to conventional signatures.<br />Not a claim that wallets are compromised today.</p></Entrance>
  </Scene>;

  const compare = mode === "compare" || frame >= 135;
  return <Scene>
    <AbsoluteFill style={{ opacity: compare ? 0 : 0.84 }}><Capture name="hero" /></AbsoluteFill>
    <AbsoluteFill style={{ opacity: compare ? 1 : 0 }}><Capture name="comparison" /></AbsoluteFill>
    <div style={{ position: "absolute", left: portrait ? 40 : 60, right: portrait ? 40 : 60, top: portrait ? 280 : 130, padding: portrait ? 32 : 28, background: "#090909f2", border: `1px solid ${LINE}`, maxWidth: portrait ? 1000 : 900 }}>
      <Kicker>{compare ? "CONVENTIONAL ACCOUNT → FALCON VAULT" : "PROGRAM-CONTROLLED CUSTODY"}</Kicker>
      <Title style={{ fontSize: portrait ? 68 : 74, marginTop: 18 }}>{compare ? <>The key no longer<br />controls the funds.</> : <>Your SOL lives in a vault.<br />Only Falcon unlocks it.</>}</Title>
    </div>
    <div style={{ position: "absolute", left: portrait ? 54 : 90, bottom: portrait ? 510 : 160, display: "flex", flexDirection: portrait ? "column" : "row", gap: 12 }}>
      {["PDA = HASH(FALCON PUBLIC KEY)", "NO VAULT PRIVATE KEY EXISTS", "NONCE + EXPIRY · ONE-TIME USE"].map((text, index) => <div key={text} style={{ background: WHITE, color: BG, padding: "15px 20px", font: `400 ${portrait ? 22 : 18}px ${MONO}`, opacity: reveal(frame, 25 + index * 12) }}>{text}</div>)}
    </div>
  </Scene>;
}

export function VaultScene() {
  const frame = useCurrentFrame();
  const { portrait, fps } = useLayout();
  const scale = spring({ frame, fps, config: { damping: 200 } });
  return <Scene style={{ alignItems: "center", justifyContent: "center", paddingBottom: portrait ? 240 : 0 }}>
    <svg viewBox="0 0 34 32" style={{ width: portrait ? 210 : 170, transform: `scale(${scale})` }}><path fill={WHITE} fillRule="evenodd" d="M3 11 31 5l-7 8-10 2-3 4 10-2-7 8-5 1-5-5 5-7z M15 11.5l6.5-1.4-3.2 3.2z" /></svg>
    <Title style={{ fontSize: portrait ? 108 : 124, textAlign: "center", marginTop: 44 }}>A different path.</Title>
    <Kicker style={{ marginTop: 34 }}>FALQON / POST-QUANTUM AUTHORIZATION</Kicker>
  </Scene>;
}

export function LatticeScene() {
  const frame = useCurrentFrame();
  const { portrait } = useLayout();
  const width = portrait ? 950 : 1160;
  const height = portrait ? 650 : 520;
  const points: [number, number][] = [];
  for (let row = -2; row < 10; row++) for (let col = -3; col < 18; col++) {
    const x = col * 65 + row * 19;
    const y = row * 62 + col * 7;
    if (x > 20 && x < width - 20 && y > 20 && y < height - 20) points.push([x, y]);
  }
  const draw = reveal(frame, 18, 32);
  return <Scene style={{ padding: portrait ? "290px 54px" : "150px 90px" }}>
    <div style={{ display: "grid", gridTemplateColumns: portrait ? "1fr" : "1.4fr 0.8fr", gap: 50, alignItems: "center" }}>
      <div>
        <Kicker>FALCON-512 / NTRU LATTICE</Kicker>
        <Title style={{ fontSize: portrait ? 72 : 82, marginTop: 22 }}>A short vector.<br />A hard problem.</Title>
        <svg viewBox={`0 0 ${width} ${height}`} style={{ width: "100%", marginTop: 38, border: `1px solid ${LINE}`, background: "#0c0c0c" }}>
          {points.map(([x, y], index) => <circle key={index} cx={x} cy={y} r="4" fill="#777" opacity={reveal(frame, index % 24, 14)} />)}
          <line x1="160" y1={height - 100} x2="490" y2={height - 245} stroke="#777" strokeWidth="3" strokeDasharray="10 10" />
          <line x1="160" y1={height - 100} x2="340" y2={height - 380} stroke="#777" strokeWidth="3" strokeDasharray="10 10" />
          <circle cx={width * 0.67} cy={height * 0.34} r="13" fill="none" stroke={WHITE} strokeWidth="3" />
          <circle cx={width * 0.56} cy={height * 0.48} r="9" fill={WHITE} />
          <line x1={width * 0.56} y1={height * 0.48} x2={width * 0.67} y2={height * 0.34} stroke={WHITE} strokeWidth="5" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - draw} />
          <text x={width * 0.67 + 25} y={height * 0.34} fill={WHITE} fontFamily={MONO} fontSize="22">c = hash target</text>
          <text x={width * 0.56 - 20} y={height * 0.48 + 42} fill={MUTED} fontFamily={MONO} fontSize="22">v = nearby point</text>
          <text x={width * 0.61} y={height * 0.49} fill={WHITE} fontFamily={MONO} fontSize="26">s</text>
        </svg>
      </div>
      <div style={{ display: "grid", gap: 22 }}>
        {["NIST-SELECTED · 2022", "FN-DSA / FIPS 206 IN FINALIZATION", "Z_q[x] / (x⁵¹² + 1)", "q = 12289", "A SHORT LATTICE VECTOR ONLY THE PRIVATE KEY CAN FIND"].map((text, index) => <Entrance key={text} at={index * 8} style={{ borderTop: `1px solid ${LINE}`, paddingTop: 18, color: index === 4 ? MUTED : WHITE, font: `400 ${portrait ? 24 : 20}px/1.5 ${MONO}` }}>{text}</Entrance>)}
      </div>
    </div>
  </Scene>;
}

export function PipelineScene() {
  const frame = useCurrentFrame();
  const { portrait } = useLayout();
  const cards = [
    ["01 / KEYGEN", "ON YOUR DEVICE", "sample small f, g", "public key → 897 B"],
    ["02 / SIGN", "WEBASSEMBLY · LOCAL", "SHAKE256 + 40 B salt", "signature → ~666 B"],
    ["03 / VERIFY", "ON SOLANA MAINNET", "check norm bound", "accept / reject"],
  ];
  return <Scene style={{ padding: portrait ? "320px 54px" : "190px 90px" }}>
    <Kicker>ONE AUTHORIZATION PATH</Kicker>
    <Title style={{ margin: "22px 0 58px" }}>Generate. Sign. Verify.</Title>
    <div style={{ display: "grid", gridTemplateColumns: portrait ? "1fr" : "repeat(3, 1fr)", gap: 20 }}>
      {cards.map((card, index) => <div key={card[0]} style={{ border: `1px solid ${index === 2 ? "#888" : LINE}`, padding: portrait ? 30 : 32, background: index === 2 ? WHITE : "#101010", color: index === 2 ? BG : WHITE, opacity: reveal(frame, index * 15), transform: `translateX(${(1 - reveal(frame, index * 15)) * 90}px)` }}>
        <Kicker style={{ color: index === 2 ? "#444" : MUTED }}>{card[0]}</Kicker>
        <h2 style={{ font: `600 ${portrait ? 34 : 30}px ${HEADING}`, margin: "28px 0 62px" }}>{card[1]}</h2>
        <p style={{ font: `400 ${portrait ? 25 : 21}px/1.6 ${MONO}` }}>{card[2]}<br />{card[3]}</p>
      </div>)}
    </div>
  </Scene>;
}

export function BackupScene({ stage }: { stage: number }) {
  const frame = useCurrentFrame();
  const { portrait } = useLayout();
  const shots = [
    { name: "wallet-create", step: "01 / CREATE", title: "A wallet in seconds.", note: "REAL MAINNET WALLET · LOCAL KEY GENERATION" },
    { name: "wallet-password", step: "02 / ENCRYPT", title: "Keys stay on your device.", note: "PASSWORD CONCEALED · ENCRYPTED AT REST" },
    { name: "wallet-backup-check", step: "03 / VERIFY", title: "Back it up. Prove it restores.", note: "DOWNLOADED ✓ · RESTORE CHECKED ✓" },
  ];
  const shot = shots[stage];
  return <Scene>
    <AbsoluteFill style={{ left: portrait ? 0 : "25%", top: portrait ? 180 : 0, bottom: portrait ? 300 : 0, opacity: 0.9 }}><Capture name={shot.name} position={portrait ? "top" : "center"} /></AbsoluteFill>
    <div style={{ position: "absolute", left: portrait ? 42 : 58, right: portrait ? 42 : "65%", top: portrait ? 300 : 230, bottom: portrait ? undefined : 180, background: "#090909f5", border: `1px solid ${LINE}`, padding: portrait ? 34 : 38 }}>
      <Kicker>{shot.step}</Kicker>
      <Title style={{ fontSize: portrait ? 70 : 67, marginTop: 24 }}>{shot.title}</Title>
      <p style={{ font: `400 ${portrait ? 24 : 19}px/1.6 ${MONO}`, color: MUTED, marginTop: 36 }}>{shot.note}</p>
      <div style={{ marginTop: 50, height: 4, background: "#252525" }}><div style={{ height: "100%", width: `${reveal(frame) * 100}%`, background: WHITE }} /></div>
    </div>
  </Scene>;
}

export function DepositScene() {
  const frame = useCurrentFrame();
  const { portrait } = useLayout();
  return <Scene>
    <AbsoluteFill style={{ left: portrait ? 0 : "23%", opacity: 0.76 }}><Capture name="wallet-receive" position="center" /></AbsoluteFill>
    <div style={{ position: "absolute", left: portrait ? 54 : 80, top: portrait ? 300 : 190, width: portrait ? 972 : 760, background: "#090909f5", border: `1px solid ${LINE}`, padding: portrait ? 42 : 44 }}>
      <Kicker>REAL VAULT ADDRESS / SOLANA MAINNET</Kicker>
      <Title style={{ fontSize: portrait ? 78 : 82, marginTop: 26 }}>Deposit SOL.<br />Activate automatically.</Title>
      <div style={{ display: "flex", alignItems: "center", gap: 20, marginTop: 50, font: `400 ${portrait ? 27 : 22}px ${MONO}` }}>
        <span style={{ border: `1px solid ${LINE}`, padding: 18 }}>YOUR DEPOSIT</span><span>→</span><span style={{ background: WHITE, color: BG, padding: 18 }}>VAULT ACTIVE</span>
      </div>
      <p style={{ color: MUTED, font: `400 ${portrait ? 27 : 22}px/1.6 Manrope`, marginTop: 34 }}>The vault PDA is derived from your Falcon public key.<br />No vault private key exists.</p>
    </div>
  </Scene>;
}

const intentFields = [
  ["DOMAIN SEPARATOR", 14], ["VER", 1], ["IX", 1], ["DEPLOYMENT", 32], ["PROGRAM", 32], ["VAULT", 32], ["RECIPIENT", 32], ["RESERVED", 1], ["AMOUNT", 8], ["NONCE", 8], ["EXPIRY", 8], ["FEE MODE", 1], ["FEE", 8],
];

export function IntentScene() {
  const frame = useCurrentFrame();
  const { portrait } = useLayout();
  let cursor = 0;
  return <Scene style={{ padding: portrait ? "300px 54px" : "160px 90px" }}>
    <Kicker>178-BYTE CANONICAL SIGNED INTENT</Kicker>
    <Title style={{ fontSize: portrait ? 74 : 84, margin: "22px 0 46px" }}>One exact transfer.<br />Nothing else.</Title>
    <div style={{ display: "grid", gridTemplateColumns: portrait ? "1fr 1fr" : "repeat(5, 1fr)", gap: 8 }}>
      {intentFields.map(([label, size], index) => {
        const start = cursor;
        cursor += Number(size);
        return <div key={String(label)} style={{ border: `1px solid ${LINE}`, padding: portrait ? 20 : 22, background: reveal(frame, index * 2, 12) > 0.5 ? "#f0f0f0" : "#111", color: reveal(frame, index * 2, 12) > 0.5 ? BG : MUTED }}>
          <span style={{ font: `400 ${portrait ? 20 : 17}px ${MONO}` }}>{String(start).padStart(3, "0")}—{String(cursor).padStart(3, "0")}</span>
          <strong style={{ display: "block", font: `500 ${portrait ? 25 : 22}px ${MONO}`, marginTop: 12 }}>{label}</strong>
          <span style={{ font: `400 18px ${MONO}` }}>{size} B</span>
        </div>;
      })}
    </div>
    <Entrance at={34}><p style={{ font: `400 ${portrait ? 28 : 24}px ${MONO}`, marginTop: 34 }}>NONCE + EXPIRY · BLOCKS REPLAY</p></Entrance>
  </Scene>;
}

export function VerificationScene() {
  const frame = useCurrentFrame();
  const { portrait } = useLayout();
  const verify = reveal(frame, 18, 25);
  return <Scene style={{ padding: portrait ? "320px 54px" : "190px 90px" }}>
    <Kicker>FALCON-512 / ON-CHAIN VERIFICATION</Kicker>
    <Title style={{ marginTop: 24 }}>Signed locally.<br />Verified on Solana.</Title>
    <div style={{ display: "grid", gridTemplateColumns: portrait ? "1fr" : "1fr auto 1fr", gap: 32, alignItems: "center", marginTop: 76 }}>
      <div style={{ border: `1px solid ${LINE}`, padding: 34 }}><Kicker>YOUR DEVICE</Kicker><h2 style={{ font: `500 ${portrait ? 38 : 34}px ${MONO}` }}>intent + signature</h2><p style={{ color: MUTED, fontSize: 24 }}>Private key never transmitted.</p></div>
      <div style={{ color: WHITE, font: `400 52px ${MONO}`, transform: portrait ? "rotate(90deg)" : undefined, textAlign: "center", opacity: verify }}>→</div>
      <div style={{ border: `2px solid ${WHITE}`, padding: 34, opacity: verify }}><Kicker>SOLANA MAINNET</Kicker><h2 style={{ font: `500 ${portrait ? 38 : 34}px ${MONO}` }}>signature valid ✓</h2><p style={{ color: MUTED, fontSize: 24 }}>Nonce advances. SOL moves atomically.</p></div>
    </div>
  </Scene>;
}

export function FeeScene() {
  const frame = useCurrentFrame();
  const { portrait } = useLayout();
  return <Scene style={{ padding: portrait ? "320px 54px" : "190px 90px" }}>
    <Kicker>FEE-PAYER ISOLATION</Kicker>
    <Title style={{ marginTop: 24 }}>Fees handled.<br />Authority separated.</Title>
    <div style={{ display: "grid", gridTemplateColumns: portrait ? "1fr" : "1fr 1fr", gap: 24, marginTop: 70 }}>
      <Entrance style={{ border: `1px solid ${LINE}`, padding: 38 }}><Kicker>RELAYER / ED25519</Kicker><h2 style={{ font: `500 ${portrait ? 38 : 34}px ${MONO}` }}>Pays network fees</h2><p style={{ color: MUTED, fontSize: portrait ? 28 : 24, lineHeight: 1.5 }}>No authority over vault assets.<br />Repaid with a signed 0.00001 SOL.</p></Entrance>
      <Entrance at={14} style={{ border: `1px solid ${WHITE}`, padding: 38 }}><Kicker>FALCON KEY / YOUR DEVICE</Kicker><h2 style={{ font: `500 ${portrait ? 38 : 34}px ${MONO}` }}>Authorizes withdrawal</h2><p style={{ color: MUTED, fontSize: portrait ? 28 : 24, lineHeight: 1.5 }}>Recipient, amount, nonce, expiry<br />and fee are bound into the intent.</p></Entrance>
    </div>
    <div style={{ position: "absolute", left: portrait ? 54 : 90, right: portrait ? 54 : 90, bottom: portrait ? 510 : 160, height: 3, background: LINE }}><div style={{ width: `${reveal(frame, 20) * 100}%`, height: "100%", background: WHITE }} /></div>
  </Scene>;
}

export function EvidenceScene({ kind }: { kind: "explorer" | "verified" }) {
  const frame = useCurrentFrame();
  const { portrait } = useLayout();
  if (kind === "explorer") return <Scene>
    <AbsoluteFill><Capture name="explorer-settled" /></AbsoluteFill>
    <div style={{ position: "absolute", left: portrait ? 44 : 60, top: portrait ? 280 : 120, background: WHITE, color: BG, padding: portrait ? 30 : 26, maxWidth: portrait ? 992 : 800 }}>
      <Kicker style={{ color: "#444" }}>REAL MAINNET WITHDRAWAL</Kicker>
      <div style={{ font: `600 ${portrait ? 66 : 62}px ${HEADING}`, letterSpacing: -2.5, marginTop: 12 }}>Success. Finalized.</div>
      <div style={{ font: `400 ${portrait ? 26 : 21}px ${MONO}`, marginTop: 14 }}>976 / 1,232 BYTES · 200,719 CU · ON-CHAIN PROOF</div>
    </div>
    <div style={{ position: "absolute", right: portrait ? 54 : 70, bottom: portrait ? 510 : 150, background: "#090909f2", border: `1px solid ${LINE}`, padding: 22, font: `400 ${portrait ? 23 : 19}px ${MONO}` }}>Z6AW947i…DX9<br />SOLANA EXPLORER / MAINNET</div>
  </Scene>;

  return <Scene style={{ padding: portrait ? "300px 54px" : "160px 90px" }}>
    <Kicker>INDEPENDENTLY REPRODUCIBLE PROGRAM BUILD</Kicker>
    <Title style={{ marginTop: 24 }}>Open source.<br />Verified build.</Title>
    <div style={{ marginTop: 58, border: `1px solid ${WHITE}`, padding: portrait ? 36 : 42, background: "#0d0d0d" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 20 }}><span style={{ font: `500 ${portrait ? 40 : 36}px ${MONO}` }}>OTTERSEC VERIFY</span><span style={{ background: WHITE, color: BG, padding: "12px 18px", font: `500 ${portrait ? 26 : 22}px ${MONO}` }}>VERIFIED ✓</span></div>
      <div style={{ marginTop: 44, display: "grid", gap: 20, font: `400 ${portrait ? 24 : 20}px/1.5 ${MONO}` }}>
        <span>PROGRAM&nbsp;&nbsp; sTUK4siXB7PtU3vw3qXVXhukiEPLNxKteocyj6e71W1</span>
        <span style={{ color: MUTED, overflowWrap: "anywhere" }}>HASH&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; c4c6bca00c3b4d9b2fcbcfe78e29bec20d6d8503b0242f55a69d9ed16eaa3399</span>
        <span>COMMIT&nbsp;&nbsp; dfb19930e4d0908f7c56c220bfe486f3d10a8aeb</span>
      </div>
    </div>
    <p style={{ color: MUTED, font: `400 ${portrait ? 28 : 24}px Manrope`, marginTop: 28 }}>On-chain hash matches the source build. Open source is not an audit.</p>
  </Scene>;
}

export function SourceScene() {
  const { portrait } = useLayout();
  return <Scene>
    <AbsoluteFill style={{ top: portrait ? 130 : 0, bottom: portrait ? 270 : 0 }}><Capture name="source-settled" /></AbsoluteFill>
    <div style={{ position: "absolute", left: portrait ? 44 : 60, right: portrait ? 44 : undefined, top: portrait ? 280 : 130, background: "#090909f4", border: `1px solid ${LINE}`, padding: portrait ? 36 : 34, maxWidth: portrait ? 992 : 1000 }}>
      <Kicker>DON'T TRUST. VERIFY.</Kicker>
      <Title style={{ fontSize: portrait ? 68 : 70, marginTop: 18 }}>Every line is open.</Title>
      <p style={{ font: `400 ${portrait ? 27 : 23}px ${MONO}`, color: MUTED, marginTop: 25 }}>github.com/falqonwallet/falqon<br />programs/falqon-vault/src/lib.rs</p>
    </div>
  </Scene>;
}

export function EndScene() {
  const frame = useCurrentFrame();
  const { portrait } = useLayout();
  const draw = reveal(frame, 0, 36);
  const text = reveal(frame, 24, 24);
  return <Scene style={{ alignItems: "center", justifyContent: "center", padding: portrait ? "0 54px 180px" : "0 80px" }}>
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%" }}>
      <svg viewBox="0 0 34 32" style={{ width: portrait ? 190 : 150, overflow: "visible" }}>
        <path fill={WHITE} fillOpacity={reveal(frame, 22, 20)} fillRule="evenodd" stroke={WHITE} strokeWidth="0.35" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - draw} d="M3 11 31 5l-7 8-10 2-3 4 10-2-7 8-5 1-5-5 5-7z M15 11.5l6.5-1.4-3.2 3.2z" />
      </svg>
      <div style={{ opacity: text, transform: `translateY(${(1 - text) * 26}px)`, textAlign: "center" }}>
        <h1 style={{ font: `600 ${portrait ? 120 : 116}px ${HEADING}`, letterSpacing: -6, margin: "30px 0 18px" }}>Falqon</h1>
        <p style={{ font: `500 ${portrait ? 48 : 42}px ${HEADING}`, letterSpacing: -1.5, margin: 0 }}>Built for the quantum era.</p>
        <p style={{ font: `400 ${portrait ? 30 : 25}px ${MONO}`, letterSpacing: 2, marginTop: 46 }}>FALQONWALLET.COM</p>
      </div>
    </div>
    <CornerMarks inset={portrait ? 40 : 50} />
  </Scene>;
}
