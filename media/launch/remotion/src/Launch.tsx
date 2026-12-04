import { AbsoluteFill, Composition, Sequence, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import captions from "../../captions.json";
import {
  ArchitectureScene,
  BackupScene,
  ByteScene,
  DepositScene,
  EndScene,
  EvidenceScene,
  FeeScene,
  IntentScene,
  LatticeScene,
  PipelineScene,
  SourceScene,
  ThreatScene,
  VaultScene,
  VerificationScene,
} from "./scenes";

const FPS = 30;
const DURATION = 54 * FPS;

function Chrome() {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const portrait = height > width;
  if (frame >= 48.5 * FPS) return null;
  return <>
    <div style={{ position: "absolute", top: portrait ? 82 : 42, left: portrait ? 56 : 64, right: portrait ? 56 : 64, display: "flex", justifyContent: "space-between", color: "#8f8f8f", font: "400 18px 'IBM Plex Mono'", letterSpacing: 2 }}>
      <span>FALQON / 001</span><span>SOLANA MAINNET</span>
    </div>
    <div style={{ position: "absolute", left: 0, bottom: 0, height: 3, width: `${frame / DURATION * 100}%`, background: "#fafafa" }} />
  </>;
}

function Captions() {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const portrait = height > width;
  const time = frame / FPS;
  const index = captions.findIndex((caption) => time >= caption.start && time < caption.end);
  if (index < 0 || time >= 54) return null;
  const caption = captions[index];
  const words = caption.text.split(" ");
  const active = caption.wordTimes
    ? caption.wordTimes.reduce((current, word, wordIndex) => time >= word.start ? wordIndex : current, 0)
    : Math.min(words.length - 1, Math.floor((time - caption.start) / (caption.end - caption.start) * words.length));
  return <div style={{ position: "absolute", left: portrait ? 54 : "50%", right: portrait ? 54 : undefined, bottom: portrait ? 408 : 48, transform: portrait ? undefined : "translateX(-50%)", width: portrait ? undefined : "min(1500px, 84%)", textAlign: "center", color: "#fafafa", font: `600 ${portrait ? 39 : 32}px/1.4 Manrope`, letterSpacing: -0.6, textShadow: "0 2px 16px #000", background: "#090909e8", border: "1px solid #303030", padding: portrait ? "20px 26px" : "14px 24px" }}>
    {words.map((word, wordIndex) => <span key={`${index}-${wordIndex}`} style={{ color: portrait && wordIndex > active ? "#777" : "#fafafa", transition: "color 80ms linear" }}>{word}{wordIndex < words.length - 1 ? " " : ""}</span>)}
  </div>;
}

function FontFaces() {
  return <style>{`
    @font-face{font-family:'Space Grotesk';src:url('${staticFile("fonts/space-grotesk-latin.woff2")}') format('woff2');font-style:normal;font-weight:500 700;font-display:block}
    @font-face{font-family:'Manrope';src:url('${staticFile("fonts/manrope-latin.woff2")}') format('woff2');font-style:normal;font-weight:200 800;font-display:block}
    @font-face{font-family:'IBM Plex Mono';src:url('${staticFile("fonts/ibm-plex-mono-latin.woff2")}') format('woff2');font-style:normal;font-weight:400 600;font-display:block}
  `}</style>;
}

function Film() {
  return <AbsoluteFill style={{ background: "#090909", color: "#fafafa", overflow: "hidden" }}>
    <FontFaces />
    <Sequence from={0} durationInFrames={120}><ThreatScene /></Sequence>
    <Sequence from={120} durationInFrames={123}><ByteScene /></Sequence>
    <Sequence from={243} durationInFrames={84}><ArchitectureScene mode="shor" /></Sequence>
    <Sequence from={327} durationInFrames={60}><VaultScene /></Sequence>
    <Sequence from={387} durationInFrames={147}><ArchitectureScene mode="vault" /></Sequence>
    <Sequence from={534} durationInFrames={51}><LatticeScene /></Sequence>
    <Sequence from={585} durationInFrames={99}><ArchitectureScene mode="compare" /></Sequence>
    <Sequence from={684} durationInFrames={36}><PipelineScene /></Sequence>
    <Sequence from={720} durationInFrames={60}><BackupScene stage={0} /></Sequence>
    <Sequence from={780} durationInFrames={60}><BackupScene stage={1} /></Sequence>
    <Sequence from={840} durationInFrames={66}><BackupScene stage={2} /></Sequence>
    <Sequence from={906} durationInFrames={114}><DepositScene /></Sequence>
    <Sequence from={1020} durationInFrames={42}><IntentScene /></Sequence>
    <Sequence from={1062} durationInFrames={108}><VerificationScene /></Sequence>
    <Sequence from={1170} durationInFrames={66}><FeeScene /></Sequence>
    <Sequence from={1236} durationInFrames={63}><EvidenceScene kind="explorer" /></Sequence>
    <Sequence from={1299} durationInFrames={69}><EvidenceScene kind="verified" /></Sequence>
    <Sequence from={1368} durationInFrames={87}><SourceScene /></Sequence>
    <Sequence from={1455} durationInFrames={165}><EndScene /></Sequence>
    <Grid />
    <Chrome />
    <Captions />
  </AbsoluteFill>;
}

function Grid() {
  const { width, height } = useVideoConfig();
  return <svg style={{ position: "absolute", inset: 0, opacity: 0.045, pointerEvents: "none", mixBlendMode: "screen" }} width={width} height={height}>
    <defs><pattern id="global-grid" width="64" height="64" patternUnits="userSpaceOnUse"><path d="M64 0H0V64" fill="none" stroke="#fafafa" strokeWidth="1" /></pattern></defs>
    <rect width={width} height={height} fill="url(#global-grid)" />
  </svg>;
}

export function Launch() {
  return <>
    <Composition id="Launch-16x9" component={Film} durationInFrames={DURATION} fps={FPS} width={1920} height={1080} />
    <Composition id="Launch-9x16" component={Film} durationInFrames={DURATION} fps={FPS} width={1080} height={1920} />
    <Composition id="Thumbnail-4x5" component={EndScene} durationInFrames={DURATION} fps={FPS} width={1080} height={1350} />
  </>;
}
