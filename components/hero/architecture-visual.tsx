import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  CHECKS, FEE_PAYER, LABEL_X, LAYERS, RECIPIENT, SIZE, STEPS, Y, frameFor, latticePoints, project, type Vec3,
} from "./architecture";

const Scene = lazy(() => import("./architecture-scene"));

class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? null : this.props.children; }
}

const FRAME = frameFor(false);

// ---------------------------------------------------------------- static SVG fallback

type P2 = [number, number];
const toSvg = (point: Vec3): P2 => { const [x, y] = project(point); return [x, -y]; };
const path = (points: P2[]) => points.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(" ");

function hull(points: P2[]) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: P2[] = [];
  for (const p of sorted) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  const upper: P2[] = [];
  for (const p of [...sorted].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

function Prism({ outline, top, bottom, face = "#1b1b1b", side = "#1e1e1e", stroke = "#4a4a4a" }: {
  outline: Array<[number, number]>; top: number; bottom: number; face?: string; side?: string; stroke?: string;
}) {
  const upper = outline.map(([x, z]) => toSvg([x, top, z]));
  const lower = outline.map(([x, z]) => toSvg([x, bottom, z]));
  return <g strokeWidth="0.018" stroke={stroke} strokeLinejoin="round">
    <polygon points={path(hull([...upper, ...lower]))} fill={side} />
    <polygon points={path(upper)} fill={face} />
  </g>;
}

const square = (half: number): Array<[number, number]> => [[-half, -half], [half, -half], [half, half], [-half, half]];
const polygon = (radius: number, sides: number, phase = 0): Array<[number, number]> =>
  Array.from({ length: sides }, (_, i) => [Math.cos(phase + (i / sides) * Math.PI * 2) * radius, Math.sin(phase + (i / sides) * Math.PI * 2) * radius]);

function StaticArchitecture() {
  const left = -FRAME.width * FRAME.originX;
  const topEdge = -FRAME.height * FRAME.originY;
  const plate = SIZE.plate / 2;
  const { points } = latticePoints(false);
  const doorY = Y.vault - (Y.vault - Y.vaultBottom) * 0.52;
  const door = polygon(0.36, 32).map(([a, b]) => toSvg([a, doorY + b, SIZE.vault / 2 + 0.02]));
  const axisTop = toSvg([0, Y.browser - SIZE.browserDepth, 0]);
  const axisBottom = toSvg([0, Y.vault, 0]);
  return <svg className="arch-static" viewBox={`${left} ${topEdge} ${FRAME.width} ${FRAME.height}`} aria-hidden="true">
    {/* vault + recipient */}
    <Prism outline={square(SIZE.vault / 2)} top={Y.vault} bottom={Y.vaultBottom} face="#353535" side="#1c1c1c" />
    <Prism outline={square(SIZE.vault / 2 - 0.25)} top={Y.vault + 0.03} bottom={Y.vault} face="#262626" side="#1a1a1a" />
    <polygon points={path(door)} fill="#bdbdbd" stroke="#4a4a4a" strokeWidth="0.018" />
    <Prism outline={polygon(0.35, 32)} top={RECIPIENT[1] + 0.03} bottom={RECIPIENT[1] - 0.02} face="#3a3a3a" side="#1a1a1a" stroke="#5a5a5a" />
    <Prism outline={polygon(0.17, 24).map(([x, z]) => [x + RECIPIENT[0], z + RECIPIENT[2]])} top={RECIPIENT[1] + 0.12} bottom={RECIPIENT[1] + 0.07} face="#d4d4d4" side="#8a8a8a" stroke="#8a8a8a" />
    {/* program */}
    <Prism outline={polygon(SIZE.programRadius, 8, Math.PI / 8)} top={Y.program} bottom={Y.program - SIZE.programDepth} face="#333333" side="#1e1e1e" />
    <polygon points={path(polygon(0.86, 48).map(([x, z]) => toSvg([x, Y.program + 0.02, z])))} fill="none" stroke="#c9c9c9" strokeWidth="0.03" />
    <Prism outline={polygon(0.37, 6)} top={Y.program + 0.06} bottom={Y.program} face="#6a6a6a" side="#2a2a2a" />
    <Prism outline={polygon(0.24, 6).map(([x, z]) => [x + FEE_PAYER[0], z + FEE_PAYER[2]])} top={FEE_PAYER[1] + 0.045} bottom={FEE_PAYER[1] - 0.045} face="#262626" side="#141414" stroke="#6a6a6a" />
    <polyline points={path([toSvg([FEE_PAYER[0] + 0.12, FEE_PAYER[1], FEE_PAYER[2] - 0.2]), toSvg([-0.18, Y.program - 0.16, SIZE.programRadius * 0.92])])} stroke="#6a6a6a" strokeWidth="0.022" strokeDasharray="0.07 0.06" fill="none" />
    {/* falcon lattice */}
    <Prism outline={square(plate)} top={Y.falcon} bottom={Y.falcon - 0.07} face="#262626" side="#1a1a1a" />
    {points.map((p) => { const [x, y] = toSvg([p.x, Y.falcon + 0.05, p.z]); return <circle key={`${p.i},${p.j}`} cx={x} cy={y} r="0.038" fill="#8a8a8a" />; })}
    {/* browser */}
    <Prism outline={square(plate)} top={Y.browser} bottom={Y.browser - SIZE.browserDepth} face="#333333" side="#1e1e1e" />
    <polygon points={path([[-plate + 0.15, 0.82], [plate - 0.15, 0.82], [plate - 0.15, -plate + 0.48], [-plate + 0.15, -plate + 0.48]].map(([x, z]) => toSvg([x, Y.browser, z])))} fill="#0d0d0d" />
    {Array.from({ length: 30 }, (_, i) => {
      const [x, y] = toSvg([-0.55 + i * (1.6 / 30), Y.browser, 0.42]);
      const h = (0.05 + ((i * 37) % 11) / 11 * 0.16) * Math.cos((26 * Math.PI) / 180);
      return <rect key={i} x={x - 0.016} y={y - h} width="0.032" height={h} fill="#cfcfcf" />;
    })}
    {/* data path */}
    <line x1={axisTop[0]} y1={axisTop[1]} x2={axisBottom[0]} y2={axisBottom[1]} stroke="#7a7a7a" strokeWidth="0.022" strokeDasharray="0.08 0.08" />
    {/* leader lines */}
    {LAYERS.map((layer) => {
      const [x1, y1] = toSvg(layer.edge);
      return <g key={layer.id}>
        <line x1={x1} y1={y1} x2={LABEL_X - 0.12} y2={-layer.y * Math.cos((26 * Math.PI) / 180)} stroke="#4d4d4d" strokeWidth="0.016" />
        <circle cx={x1} cy={y1} r="0.035" fill="#8a8a8a" />
      </g>;
    })}
  </svg>;
}

function StaticLabels() {
  // Positions live in styles/global.css ([data-slot]) because the CSP forbids inline style attributes.
  return <div className="arch-static-labels" aria-hidden="true">
    {LAYERS.map((layer) => <div key={layer.id} className="arch-note" data-slot={layer.id} data-state="active">
      <p className="arch-note-title"><span>{layer.index}</span>{layer.title}</p>
      <p className="arch-note-body"><span className="arch-long">{layer.body}</span><span className="arch-short">{layer.short}</span></p>
      {layer.id === "program" && <ul className="arch-checks">{CHECKS.map((label) => <li key={label} data-on="true">{label}</li>)}</ul>}
    </div>)}
    <div className="arch-tag" data-slot="feePayer"><p>Fee payer<span className="arch-long"> · Ed25519</span></p><span className="arch-long">Pays fees. No vault authority.</span><span className="arch-short">Fees only</span></div>
    <div className="arch-tag" data-slot="recipient"><p>Recipient</p><span>Receives SOL</span></div>
  </div>;
}

// ---------------------------------------------------------------- figure

export function ArchitectureVisual() {
  const figure = useRef<HTMLElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const [entered, setEntered] = useState(false);
  const [visible, setVisible] = useState(false);
  const [foreground, setForeground] = useState(true);
  const [reduced, setReduced] = useState(false);
  const [compact, setCompact] = useState(false);
  const [webgl, setWebgl] = useState(false);
  const [live, setLive] = useState(false);
  const [step, setStep] = useState(0);
  const onStep = useCallback((next: number) => { setStep(next); setLive(true); }, []);

  useEffect(() => {
    const element = figure.current;
    if (!element) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const device = window.matchMedia("(max-width: 740px), (pointer: coarse)");
    const updateMotion = () => setReduced(motion.matches);
    const updateDevice = () => setCompact(device.matches);
    const updateForeground = () => setForeground(document.visibilityState === "visible");
    updateMotion(); updateDevice(); updateForeground();
    try {
      const probe = document.createElement("canvas");
      setWebgl(Boolean(probe.getContext("webgl2") ?? probe.getContext("webgl")));
    } catch { setWebgl(false); }
    motion.addEventListener("change", updateMotion);
    device.addEventListener("change", updateDevice);
    document.addEventListener("visibilitychange", updateForeground);
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting);
      if (entry.isIntersecting) setEntered(true);
    }, { rootMargin: "120px" });
    observer.observe(element);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", updateMotion);
      device.removeEventListener("change", updateDevice);
      document.removeEventListener("visibilitychange", updateForeground);
    };
  }, []);

  const current = STEPS[step];
  const animated = live && !reduced;

  return <figure
    ref={figure}
    className="arch-visual"
    data-live={live ? "true" : undefined}
    aria-labelledby="arch-caption"
    onPointerMove={(event) => {
      if (event.pointerType !== "mouse" || compact || reduced) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      pointer.current.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
      pointer.current.y = ((event.clientY - bounds.top) / bounds.height) * 2 - 1;
    }}
    onPointerLeave={() => { pointer.current.x = 0; pointer.current.y = 0; }}
  >
    <figcaption id="arch-caption" className="sr-only">
      How a Falqon withdrawal is authorized.
      <ol>
        {LAYERS.map((layer) => <li key={layer.id}>{layer.title}: {layer.body}</li>)}
        <li>A separate Ed25519 fee payer pays network fees and has no authority over the vault.</li>
      </ol>
    </figcaption>
    <div className="arch-stage">
      <StaticArchitecture />
      <StaticLabels />
      {entered && webgl && <SceneBoundary>
        <Suspense fallback={null}>
          <Scene compact={compact} reduced={reduced} active={visible && foreground} pointer={pointer} onStep={onStep} />
        </Suspense>
      </SceneBoundary>}
    </div>
    <ol className="arch-legend" aria-hidden="true">
      {LAYERS.map((layer) => <li key={layer.id} data-state={!animated || STEPS[step].layer === layer.id ? "active" : undefined}>
        <p className="arch-note-title"><span>{layer.index}</span>{layer.title}</p>
        <p>{layer.short}</p>
      </li>)}
    </ol>
    <div className="arch-progress" aria-hidden="true">
      <ol>
        {STEPS.map((item, i) => <li key={item.title} data-state={!animated ? "done" : i === step ? "active" : i < step ? "done" : undefined}>
<span>{String(i + 1).padStart(2, "0")}</span>
        </li>)}
      </ol>
      <p>{animated
        ? <><strong>{current.title}.</strong> {current.body}</>
        : <><strong>Withdrawal flow.</strong> Sign locally, verify on-chain, transfer from the vault.</>}</p>
    </div>
  </figure>;
}
