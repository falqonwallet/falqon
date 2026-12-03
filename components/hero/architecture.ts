// Shared layout, copy and timeline for the hero architecture illustration.
// Both the WebGL scene and the static SVG fallback are derived from these values,
// so the two renderings describe the same structure in the same positions.

export type Vec3 = readonly [number, number, number];

export const AZIMUTH = Math.PI / 4;
export const ELEVATION = (26 * Math.PI) / 180;

/** Unit vectors of the orthographic view: screen right, screen up, towards camera. */
export const VIEW = {
  right: [Math.cos(AZIMUTH), 0, -Math.sin(AZIMUTH)] as Vec3,
  up: [-Math.sin(ELEVATION) * Math.sin(AZIMUTH), Math.cos(ELEVATION), -Math.sin(ELEVATION) * Math.cos(AZIMUTH)] as Vec3,
  toward: [Math.cos(ELEVATION) * Math.sin(AZIMUTH), Math.sin(ELEVATION), Math.cos(ELEVATION) * Math.cos(AZIMUTH)] as Vec3,
};

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** World point -> screen-plane coordinates in world units (x right, y up). */
export function project(point: Vec3): [number, number] {
  return [dot(point, VIEW.right), dot(point, VIEW.up)];
}

/** Frame in world units and where the world origin sits inside it (fractions of width/height). */
export function frameFor(_compact: boolean) {
  // One composition for every breakpoint keeps the WebGL scene and the static SVG aligned.
  return { width: 10.4, height: 10.3, originX: 0.415, originY: 0.39 };
}

export function viewport(width: number, height: number, compact: boolean) {
  const frame = frameFor(compact);
  const zoom = Math.min(width / frame.width, height / frame.height);
  return { zoom, originX: width * frame.originX, originY: height * frame.originY };
}

export const LABEL_X = 2.25; // screen-space column (world units right of the stack axis)

export const Y = {
  browser: 3.3,
  falcon: 1.1,
  program: -1.1,
  vault: -3.3,
  vaultBottom: -4.3,
};

export const SIZE = { plate: 2.6, vault: 2.3, programRadius: 1.48, browserDepth: 0.16, programDepth: 0.3 };

export const FEE_PAYER: Vec3 = [-1.05, Y.program - 0.18, 3.25];
/** Gap below each object where its tag starts (tags hang downward from this point). */
export const TAG_OFFSET = { feePayer: -0.3, recipient: -0.3 };
export const RECIPIENT: Vec3 = [0, Y.vaultBottom, 2.95];

export type LayerId = "browser" | "falcon" | "program" | "vault";

export const LAYERS: ReadonlyArray<{
  id: LayerId;
  index: string;
  title: string;
  body: string;
  /** One-line variant for narrow screens. */
  short: string;
  y: number;
  /** Rightmost point of the layer on screen, where its leader line starts. */
  edge: Vec3;
}> = [
  {
    id: "browser", index: "01", title: "Your browser", y: Y.browser,
    body: "Creates the Falcon-512 key and signs withdrawals on your device. The key never leaves it.",
    short: "Key and signing stay local",
    edge: [SIZE.plate / 2, Y.browser, -SIZE.plate / 2],
  },
  {
    id: "falcon", index: "02", title: "Falcon-512", y: Y.falcon,
    body: "A ~666-byte signature: a short NTRU-lattice vector only the private key can find.",
    short: "Lattice signature, ~666 B",
    edge: [SIZE.plate / 2, Y.falcon, -SIZE.plate / 2],
  },
  {
    id: "program", index: "03", title: "Solana program", y: Y.program,
    body: "Verifies the signature against the stored key and advances the nonce to stop replays.",
    short: "Verifies and blocks replays",
    edge: [SIZE.programRadius * Math.SQRT1_2, Y.program, -SIZE.programRadius * Math.SQRT1_2],
  },
  {
    id: "vault", index: "04", title: "PDA vault", y: Y.vault,
    body: "Program-owned account. Pays out only after a verified Falcon authorization.",
    short: "Releases SOL only when verified",
    edge: [SIZE.vault / 2, Y.vault, -SIZE.vault / 2],
  },
];

export const CHECKS = ["Signature", "Nonce", "Intent"] as const;

/** Positions (percent of the stage) of the static fallback labels. Mirrored in styles/global.css because CSP forbids inline styles. */
export function staticSlots() {
  const frame = frameFor(false);
  const left = (x: number) => +((frame.originX + x / frame.width) * 100).toFixed(2);
  const top = (y: number) => +((frame.originY - y / frame.height) * 100).toFixed(2);
  const tag = (point: Vec3, offset: number) => { const [x, y] = project(point); return { left: left(x), top: top(y + offset) }; };
  return {
    ...Object.fromEntries(LAYERS.map((layer) => [layer.id, { left: left(LABEL_X), top: top(project([0, layer.y, 0])[1]) }])),
    feePayer: tag(FEE_PAYER, TAG_OFFSET.feePayer),
    recipient: tag(RECIPIENT, TAG_OFFSET.recipient),
  } as Record<LayerId | "feePayer" | "recipient", { left: number; top: number }>;
}

// ---------------------------------------------------------------- timeline

export const CYCLE = 11.5;
/** Time used for the reduced-motion still: every stage complete. */
export const STATIC_TIME = 9.4;

export const STEPS: ReadonlyArray<{ start: number; layer: LayerId; title: string; body: string }> = [
  { start: 0, layer: "browser", title: "Sign locally", body: "The browser signs a withdrawal intent with its Falcon-512 key." },
  { start: 1.8, layer: "falcon", title: "Lattice signature", body: "The signature is a short lattice vector bound to the intent." },
  { start: 3.4, layer: "program", title: "Submit", body: "A separate Ed25519 fee payer carries the signed intent on-chain." },
  { start: 4.7, layer: "program", title: "Verify", body: "The program checks the signature, nonce and intent binding." },
  { start: 6.7, layer: "vault", title: "Authorize", body: "Verification passed. The program unlocks its PDA vault." },
  { start: 7.5, layer: "vault", title: "Transfer", body: "SOL moves from the vault to the recipient." },
];

export function stepAt(time: number) {
  let index = 0;
  STEPS.forEach((step, i) => { if (time >= step.start) index = i; });
  return index;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const span = (time: number, from: number, to: number) => clamp01((time - from) / (to - from));
const ease = (value: number) => value * value * (3 - 2 * value);

/** All animated quantities for a moment in the cycle. Every value is 0 at t = 0 and fades out before CYCLE. */
export function phases(time: number) {
  const reset = 1 - ease(span(time, CYCLE - 1.1, CYCLE - 0.15));
  return {
    reset,
    sign: ease(span(time, 0.25, 1.65)) * reset,
    keyGlow: (span(time, 0.05, 0.4) - span(time, 1.6, 2.0)) ,
    target: ease(span(time, 1.85, 2.3)) * reset,
    vector: ease(span(time, 2.25, 3.2)) * reset,
    packetDown: ease(span(time, 1.8, 3.35)),
    packetOn: span(time, 1.75, 1.9) - span(time, 4.9, 5.3),
    packetVerify: ease(span(time, 3.4, 4.6)),
    fee: span(time, 3.3, 3.6) - span(time, 4.5, 5.0),
    sweep: span(time, 4.7, 6.5),
    sweepOn: span(time, 4.6, 4.8) - span(time, 6.45, 6.8),
    checks: [time >= 5.15, time >= 5.7, time >= 6.25].map((on) => (on ? reset : 0)),
    verified: span(time, 6.25, 6.5) * reset,
    pulse: span(time, 6.7, 7.5),
    dial: ease(span(time, 6.8, 7.6)),
    coin: ease(span(time, 7.55, 9.1)),
    coinOn: span(time, 7.5, 7.7) * reset,
    landed: span(time, 9.0, 9.2) * reset,
  };
}

export type Phases = ReturnType<typeof phases>;

// ---------------------------------------------------------------- lattice

/** Points of a skewed 2D lattice (x, z) clipped to the Falcon plate. */
export function latticePoints(compact: boolean) {
  const b1 = [0.36, 0.08];
  const b2 = [0.13, 0.33];
  const limit = SIZE.plate / 2 - 0.2;
  const points: Array<{ i: number; j: number; x: number; z: number }> = [];
  const range = compact ? 5 : 6;
  for (let i = -range; i <= range; i++) {
    for (let j = -range; j <= range; j++) {
      const x = i * b1[0] + j * b2[0];
      const z = i * b1[1] + j * b2[1];
      if (Math.abs(x) <= limit && Math.abs(z) <= limit) points.push({ i, j, x, z });
    }
  }
  return { points, b1, b2 };
}

/** Hash target H(m) and its nearest lattice point; the difference is the short signature vector. */
export const HASH_TARGET: [number, number] = [0.25, 0.18];
export const NEAREST_POINT: [number, number] = [0.36, 0.08];
