import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrthographicCamera } from "@react-three/drei/core/OrthographicCamera.js";
import { Edges } from "@react-three/drei/core/Edges.js";
import { Environment } from "@react-three/drei/core/Environment.js";
import { Lightformer } from "@react-three/drei/core/Lightformer.js";
import { Line } from "@react-three/drei/core/Line.js";
import { Html } from "@react-three/drei/web/Html.js";
import { useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from "react";
import {
  BufferGeometry, Color, ExtrudeGeometry, Float32BufferAttribute, Group, InstancedMesh, MathUtils, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, Object3D, OrthographicCamera as OrthoCamera, Shape, Vector3,
} from "three";
import {
  CHECKS, CYCLE, FEE_PAYER, HASH_TARGET, LABEL_X, LAYERS, NEAREST_POINT, RECIPIENT, SIZE, STATIC_TIME, TAG_OFFSET, VIEW, Y,
  latticePoints, phases, stepAt, viewport, type LayerId, type Phases, type Vec3,
} from "./architecture";

type SceneProps = {
  compact: boolean;
  reduced: boolean;
  active: boolean;
  pointer: RefObject<{ x: number; y: number }>;
  onStep: (step: number) => void;
};

type Portal = RefObject<HTMLDivElement | null>;
type Clock = MutableRefObject<{ time: number; phases: Phases }>;

// ---------------------------------------------------------------- palette (grayscale only)

const TONE = {
  body: new Color("#3a3a3a"),
  bodyDark: new Color("#2a2a2a"),
  face: new Color("#4a4a4a"),
  silver: new Color("#d8d8d8"),
  steel: new Color("#9a9a9a"),
  edge: "#5e5e5e",
  edgeActive: "#d4d4d4",
  wire: "#5c5c5c",
  bright: new Color("#ffffff"),
};

const metal = (color: Color, roughness = 0.42, metalness = 0.75) =>
  new MeshStandardMaterial({ color, roughness, metalness });

// ---------------------------------------------------------------- geometry helpers

function slab(width: number, depth: number, height: number, radius: number, bevel = 0.018) {
  const w = width / 2 - bevel;
  const d = depth / 2 - bevel;
  const r = Math.min(radius, w, d);
  const shape = new Shape();
  shape.moveTo(-w + r, -d);
  shape.lineTo(w - r, -d);
  shape.quadraticCurveTo(w, -d, w, -d + r);
  shape.lineTo(w, d - r);
  shape.quadraticCurveTo(w, d, w - r, d);
  shape.lineTo(-w + r, d);
  shape.quadraticCurveTo(-w, d, -w, d - r);
  shape.lineTo(-w, -d + r);
  shape.quadraticCurveTo(-w, -d, -w + r, -d);
  const geometry = new ExtrudeGeometry(shape, {
    depth: height - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 5,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, -height + bevel, 0); // top surface at y = 0
  return geometry;
}

const at = (point: Vec3) => new Vector3(...point);
const screenRight = new Vector3(...VIEW.right);

function useDispose(...items: Array<{ dispose: () => void }>) {
  useEffect(() => () => items.forEach((item) => item.dispose()), items); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---------------------------------------------------------------- layers

function BrowserLayer({ clock, active, compact }: { clock: Clock; active: boolean; compact: boolean }) {
  const size = SIZE.plate;
  const bars = compact ? 22 : 30;
  const body = useMemo(() => slab(size, size, SIZE.browserDepth, 0.16), [size]);
  const bar = useMemo(() => slab(size - 0.16, 0.34, 0.05, 0.05, 0.01), [size]);
  const materials = useMemo(() => ({
    body: metal(TONE.body, 0.5, 0.6),
    bar: metal(TONE.face, 0.5, 0.6),
    screen: new MeshStandardMaterial({ color: new Color("#0d0d0d"), roughness: 0.9, metalness: 0 }),
    silver: metal(TONE.silver, 0.3, 0.9),
    bars: new MeshStandardMaterial({ color: TONE.silver, roughness: 0.4, metalness: 0.4, emissive: TONE.bright, emissiveIntensity: 0 }),
  }), []);
  useDispose(body, bar, ...Object.values(materials));
  const instanced = useRef<InstancedMesh>(null);
  const key = useRef<Group>(null);
  const heights = useMemo(() => Array.from({ length: bars }, (_, i) => 0.05 + ((i * 37) % 11) / 11 * 0.16), [bars]);
  const dummy = useMemo(() => new Object3D(), []);

  useFrame(() => {
    const p = clock.current.phases;
    const mesh = instanced.current;
    if (mesh) {
      heights.forEach((height, i) => {
        const local = MathUtils.clamp(p.sign * bars - i, 0, 1);
        dummy.position.set(-0.55 + i * (1.6 / bars), 0.002, 0.42);
        dummy.scale.set(1, Math.max(0.001, local * height), 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
    materials.bars.emissiveIntensity = 0.05 + 0.2 * p.sign;
    if (key.current) key.current.position.y = 0.02 + 0.06 * Math.max(0, p.keyGlow);
    materials.silver.emissive.setScalar(0.35 * Math.max(0, p.keyGlow));
  });

  return <group position={[0, Y.browser, 0]}>
    <mesh geometry={body} material={materials.body}>
      <Edges threshold={20} color={active ? TONE.edgeActive : TONE.edge} />
    </mesh>
    {/* title bar with window controls along the upper-right edge */}
    <mesh geometry={bar} material={materials.bar} position={[0, 0.05, -size / 2 + 0.25]}>
      <Edges threshold={20} color={TONE.edge} />
    </mesh>
    {[0, 1, 2].map((i) => <mesh key={i} position={[-size / 2 + 0.28 + i * 0.15, 0.06, -size / 2 + 0.25]} material={materials.silver}>
      <cylinderGeometry args={[0.035, 0.035, 0.02, 16]} />
    </mesh>)}
    <mesh position={[0.35, 0.056, -size / 2 + 0.25]} material={materials.screen}>
      <boxGeometry args={[1.35, 0.012, 0.16]} />
    </mesh>
    {/* recessed viewport */}
    <mesh position={[0, 0.001, 0.12]} rotation={[-Math.PI / 2, 0, 0]} material={materials.screen}>
      <planeGeometry args={[size - 0.3, size - 0.72]} />
    </mesh>
    {/* local key */}
    <group ref={key} position={[-0.88, 0.02, 0.0]} rotation={[0, Math.PI / 4, 0]}>
      <mesh material={materials.silver} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.15, 0.045, 10, 28]} />
      </mesh>
      <mesh material={materials.silver} position={[0.36, 0, 0]}>
        <boxGeometry args={[0.44, 0.06, 0.07]} />
      </mesh>
      <mesh material={materials.silver} position={[0.48, 0, 0.07]}>
        <boxGeometry args={[0.06, 0.06, 0.1]} />
      </mesh>
      <mesh material={materials.silver} position={[0.36, 0, 0.06]}>
        <boxGeometry args={[0.05, 0.06, 0.08]} />
      </mesh>
    </group>
    {/* signature bytes being produced */}
    <instancedMesh ref={instanced} args={[undefined, undefined, bars]} material={materials.bars} frustumCulled={false}>
      <boxGeometry args={[1.6 / bars * 0.42, 1, 0.1]} onUpdate={(g) => g.translate(0, 0.5, 0)} />
    </instancedMesh>
    <mesh position={[0.25, 0.003, 0.68]} rotation={[-Math.PI / 2, 0, 0]} material={materials.bar}>
      <planeGeometry args={[1.7, 0.02]} />
    </mesh>
  </group>;
}

function FalconLayer({ clock, active, compact }: { clock: Clock; active: boolean; compact: boolean }) {
  const size = SIZE.plate;
  const { points, b1, b2 } = useMemo(() => latticePoints(compact), [compact]);
  const plate = useMemo(() => slab(size, size, 0.07, 0.12, 0.012), [size]);
  const grid = useMemo(() => {
    const index = new Map(points.map((p) => [`${p.i},${p.j}`, p]));
    const positions: number[] = [];
    for (const p of points) {
      for (const [di, dj] of [[1, 0], [0, 1]]) {
        const q = index.get(`${p.i + di},${p.j + dj}`);
        if (q) positions.push(p.x, 0.004, p.z, q.x, 0.004, q.z);
      }
    }
    return new BufferGeometry().setAttribute("position", new Float32BufferAttribute(positions, 3));
  }, [points]);
  const materials = useMemo(() => ({
    plate: metal(TONE.bodyDark, 0.55, 0.5),
    peg: metal(TONE.steel, 0.35, 0.85),
    grid: new MeshBasicMaterial({ color: "#3a3a3a" }),
    target: new MeshBasicMaterial({ color: TONE.bright, transparent: true, opacity: 0 }),
    vector: new MeshStandardMaterial({ color: TONE.bright, emissive: TONE.bright, emissiveIntensity: 0.6, roughness: 0.3 }),
    nearest: new MeshStandardMaterial({ color: TONE.silver, emissive: TONE.bright, emissiveIntensity: 0, roughness: 0.3, metalness: 0.6 }),
  }), []);
  useDispose(plate, grid, ...Object.values(materials));
  const pegs = useRef<InstancedMesh>(null);
  const vector = useRef<Mesh>(null);
  const target = useRef<Group>(null);

  useEffect(() => {
    const mesh = pegs.current;
    if (!mesh) return;
    const dummy = new Object3D();
    points.forEach((p, i) => {
      dummy.position.set(p.x, 0.035, p.z);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }, [points]);

  const [tx, tz] = HASH_TARGET;
  const [nx, nz] = NEAREST_POINT;
  const length = Math.hypot(tx - nx, tz - nz);
  const angle = Math.atan2(-(tz - nz), tx - nx);

  useFrame(() => {
    const p = clock.current.phases;
    materials.target.opacity = p.target;
    if (target.current) target.current.scale.setScalar(0.6 + 0.4 * p.target);
    if (vector.current) {
      vector.current.scale.set(Math.max(0.001, p.vector), 1, 1);
      vector.current.visible = p.vector > 0.001;
    }
    materials.nearest.emissiveIntensity = 0.9 * p.vector;
  });

  return <group position={[0, Y.falcon, 0]}>
    <mesh geometry={plate} material={materials.plate}>
      <Edges threshold={20} color={active ? TONE.edgeActive : TONE.edge} />
    </mesh>
    <lineSegments geometry={grid} material={materials.grid} />
    <instancedMesh ref={pegs} args={[undefined, undefined, points.length]} material={materials.peg}>
      <cylinderGeometry args={[0.032, 0.04, 0.07, 10]} />
    </instancedMesh>
    {/* basis vectors b1, b2 from the origin point */}
    <Line points={[[0, 0.07, 0], [b1[0], 0.07, b1[1]]]} color="#9a9a9a" lineWidth={1.6} />
    <Line points={[[0, 0.07, 0], [b2[0], 0.07, b2[1]]]} color="#9a9a9a" lineWidth={1.6} />
    {/* nearest lattice point to H(m) */}
    <mesh position={[nx, 0.05, nz]} material={materials.nearest}>
      <cylinderGeometry args={[0.07, 0.075, 0.12, 16]} />
    </mesh>
    {/* hash target H(m) */}
    <group ref={target} position={[tx, 0.08, tz]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} material={materials.target}>
        <ringGeometry args={[0.075, 0.105, 32]} />
      </mesh>
    </group>
    {/* the short vector s: lattice point -> target */}
    <group position={[nx, 0.09, nz]} rotation={[0, angle, 0]}>
      <mesh ref={vector} material={materials.vector}>
        <boxGeometry args={[length, 0.03, 0.04]} onUpdate={(g) => g.translate(length / 2, 0, 0)} />
      </mesh>
    </group>
  </group>;
}

function ProgramLayer({ clock, active }: { clock: Clock; active: boolean }) {
  const radius = SIZE.programRadius;
  const materials = useMemo(() => ({
    body: metal(TONE.body, 0.45, 0.65),
    ring: metal(TONE.silver, 0.3, 0.9),
    socket: new MeshStandardMaterial({ color: TONE.face, roughness: 0.5, metalness: 0.5, emissive: TONE.bright, emissiveIntensity: 0 }),
    sweep: new MeshBasicMaterial({ color: TONE.bright, transparent: true, opacity: 0, depthWrite: false }),
    checks: [0, 1, 2].map(() => new MeshStandardMaterial({ color: TONE.steel, roughness: 0.35, metalness: 0.7, emissive: TONE.bright, emissiveIntensity: 0 })),
  }), []);
  useDispose(materials.body, materials.ring, materials.socket, materials.sweep, ...materials.checks);
  const sweep = useRef<Mesh>(null);

  useFrame(() => {
    const p = clock.current.phases;
    materials.sweep.opacity = 0.75 * Math.max(0, p.sweepOn);
    if (sweep.current) sweep.current.rotation.z = -p.sweep * Math.PI * 2;
    p.checks.forEach((on, i) => { materials.checks[i].emissiveIntensity = 0.85 * on; });
    materials.socket.emissiveIntensity = 0.55 * p.verified + 0.25 * Math.max(0, p.packetOn) * p.packetVerify;
  });

  const checkAngles = [Math.PI * 0.95, Math.PI * 1.25, Math.PI * 1.55];

  return <group position={[0, Y.program, 0]}>
    <mesh position={[0, -SIZE.programDepth / 2, 0]} rotation={[0, Math.PI / 8, 0]} material={materials.body}>
      <cylinderGeometry args={[radius, radius * 1.02, SIZE.programDepth, 8]} />
      <Edges threshold={20} color={active ? TONE.edgeActive : TONE.edge} />
    </mesh>
    <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} material={materials.ring}>
      <torusGeometry args={[0.86, 0.025, 8, 64]} />
    </mesh>
    <mesh ref={sweep} position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]} material={materials.sweep}>
      <ringGeometry args={[0.92, 1.1, 48, 1, 0, Math.PI / 3]} />
    </mesh>
    <mesh position={[0, 0.03, 0]} material={materials.socket}>
      <cylinderGeometry args={[0.36, 0.38, 0.06, 6]} />
      <Edges threshold={20} color={TONE.edge} />
    </mesh>
    {checkAngles.map((angle, i) => <mesh
      key={i}
      position={[Math.cos(angle) * 1.22, 0.03, -Math.sin(angle) * 1.22]}
      rotation={[0, angle, 0]}
      material={materials.checks[i]}
    >
      <boxGeometry args={[0.1, 0.06, 0.22]} />
    </mesh>)}
  </group>;
}

function VaultLayer({ clock, active }: { clock: Clock; active: boolean }) {
  const size = SIZE.vault;
  const height = Y.vault - Y.vaultBottom;
  const body = useMemo(() => slab(size, size, height, 0.14, 0.03), [size, height]);
  const lid = useMemo(() => slab(size - 0.5, size - 0.5, 0.04, 0.08, 0.01), [size]);
  const materials = useMemo(() => ({
    body: metal(TONE.bodyDark, 0.4, 0.75),
    lid: metal(TONE.face, 0.45, 0.7),
    door: metal(TONE.silver, 0.28, 0.92),
    dial: metal(TONE.steel, 0.35, 0.85),
    coin: new MeshStandardMaterial({ color: TONE.silver, roughness: 0.25, metalness: 0.95, emissive: TONE.bright, emissiveIntensity: 0.1 }),
    pad: new MeshStandardMaterial({ color: TONE.face, roughness: 0.6, metalness: 0.4, emissive: TONE.bright, emissiveIntensity: 0 }),
  }), []);
  useDispose(body, lid, ...Object.values(materials));
  const dial = useRef<Group>(null);
  const coin = useRef<Group>(null);
  const doorZ = size / 2;
  const doorY = Y.vault - height * 0.52;
  const start = new Vector3(0, doorY, doorZ - 0.1);
  const end = new Vector3(RECIPIENT[0], RECIPIENT[1] + 0.06, RECIPIENT[2]);

  useFrame(() => {
    const p = clock.current.phases;
    if (dial.current) dial.current.rotation.z = -p.dial * Math.PI * 1.5;
    const c = coin.current;
    if (c) {
      c.visible = p.coinOn > 0.01;
      c.position.lerpVectors(start, end, p.coin);
      c.position.y += Math.sin(p.coin * Math.PI) * 0.35;
      c.scale.setScalar(Math.max(0.001, p.coinOn));
    }
    materials.pad.emissiveIntensity = 0.35 * p.landed;
  });

  return <>
    <group position={[0, Y.vault, 0]}>
      <mesh geometry={body} material={materials.body}>
        <Edges threshold={20} color={active ? TONE.edgeActive : TONE.edge} />
      </mesh>
      <mesh geometry={lid} material={materials.lid} position={[0, 0.03, 0]}>
        <Edges threshold={20} color={TONE.edge} />
      </mesh>
      {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz], i) => <mesh key={i} position={[sx * (size / 2 - 0.13), 0.01, sz * (size / 2 - 0.13)]} material={materials.dial}>
        <cylinderGeometry args={[0.045, 0.045, 0.03, 12]} />
      </mesh>)}
    </group>
    {/* door on the +z face */}
    <group position={[0, doorY, doorZ]}>
      <mesh rotation={[Math.PI / 2, 0, 0]} material={materials.door}>
        <cylinderGeometry args={[0.36, 0.36, 0.05, 40]} />
        <Edges threshold={20} color={TONE.edge} />
      </mesh>
      <group ref={dial} position={[0, 0, 0.04]}>
        <mesh rotation={[Math.PI / 2, 0, 0]} material={materials.dial}>
          <cylinderGeometry args={[0.1, 0.1, 0.05, 24]} />
        </mesh>
        {[0, 1, 2].map((i) => <mesh key={i} rotation={[0, 0, (i * Math.PI * 2) / 3]} position={[0, 0, 0.01]} material={materials.dial}>
          <boxGeometry args={[0.04, 0.5, 0.03]} />
        </mesh>)}
      </group>
    </group>
    {/* recipient pad */}
    <group position={[RECIPIENT[0], RECIPIENT[1], RECIPIENT[2]]}>
      <mesh material={materials.pad}>
        <cylinderGeometry args={[0.34, 0.36, 0.05, 40]} />
        <Edges threshold={20} color={TONE.edge} />
      </mesh>
    </group>
    <group ref={coin}>
      <mesh rotation={[0, 0, 0]} material={materials.coin}>
        <cylinderGeometry args={[0.17, 0.17, 0.045, 32]} />
        <Edges threshold={20} color="#8a8a8a" />
      </mesh>
    </group>
  </>;
}

function FeePayer({ clock }: { clock: Clock }) {
  const materials = useMemo(() => ({
    puck: new MeshStandardMaterial({ color: TONE.face, roughness: 0.5, metalness: 0.5, emissive: TONE.bright, emissiveIntensity: 0 }),
  }), []);
  useDispose(materials.puck);
  const line = useRef<{ material: { dashOffset: number; opacity: number } }>(null);
  useFrame((_, delta) => {
    const p = clock.current.phases;
    const on = Math.max(0, p.fee);
    materials.puck.emissiveIntensity = 0.35 * on;
    const l = line.current;
    if (l) { l.material.dashOffset -= delta * 0.9 * on; l.material.opacity = 0.45 + 0.55 * on; }
  });
  const to: Vec3 = [-0.18, Y.program - 0.16, SIZE.programRadius * 0.92];
  return <>
    <mesh position={at(FEE_PAYER)} material={materials.puck}>
      <cylinderGeometry args={[0.24, 0.24, 0.09, 6]} />
      <Edges threshold={20} color="#6a6a6a" />
    </mesh>
    <Line
      ref={line as never}
      points={[[FEE_PAYER[0] + 0.12, FEE_PAYER[1], FEE_PAYER[2] - 0.2], to]}
      color={TONE.wire}
      lineWidth={1.2}
      dashed
      dashSize={0.07}
      gapSize={0.06}
      transparent
    />
  </>;
}

/** Central data path with direction markers, the signed-intent packet and the authorization pulse. */
function DataPath({ clock }: { clock: Clock }) {
  const packet = useRef<Group>(null);
  const pulse = useRef<Mesh>(null);
  const path = useRef<{ material: { dashOffset: number } }>(null);
  const materials = useMemo(() => ({
    packet: new MeshStandardMaterial({ color: TONE.silver, roughness: 0.25, metalness: 0.85, emissive: TONE.bright, emissiveIntensity: 0.35 }),
    arrow: new MeshBasicMaterial({ color: "#8f8f8f" }),
    pulse: new MeshBasicMaterial({ color: TONE.bright, transparent: true, opacity: 0, depthWrite: false }),
  }), []);
  useDispose(...Object.values(materials));
  const packetGeometry = useMemo(() => slab(0.46, 0.32, 0.07, 0.05, 0.01), []);
  useDispose(packetGeometry);

  const top = Y.browser - SIZE.browserDepth - 0.05;
  const lattice = Y.falcon + 0.16;
  const socket = Y.program + 0.12;

  useFrame((_, delta) => {
    const p = clock.current.phases;
    const g = packet.current;
    if (g) {
      const on = Math.max(0, p.packetOn);
      g.visible = on > 0.01;
      g.scale.setScalar(Math.max(0.001, on));
      g.position.y = p.packetVerify > 0
        ? MathUtils.lerp(lattice - 0.22, socket, p.packetVerify)
        : MathUtils.lerp(top, lattice, p.packetDown);
      g.rotation.y = Math.PI / 4;
    }
    const m = pulse.current;
    if (m) {
      m.visible = p.pulse > 0 && p.pulse < 1;
      m.position.y = MathUtils.lerp(Y.program - SIZE.programDepth - 0.05, Y.vault + 0.1, p.pulse);
      const s = 0.4 + p.pulse * 1.6;
      m.scale.set(s, s, s);
      materials.pulse.opacity = 0.7 * Math.sin(p.pulse * Math.PI);
    }
    if (path.current) path.current.material.dashOffset += delta * 0.35;
  });

  const arrows = [Y.falcon + 0.32, Y.program + 0.34, Y.vault + 0.34];
  return <>
    <Line
      ref={path as never}
      points={[[0, top, 0], [0, Y.vault + 0.05, 0]]}
      color="#7a7a7a"
      lineWidth={1.3}
      dashed
      dashSize={0.08}
      gapSize={0.08}
    />
    {arrows.map((y) => <mesh key={y} position={[0, y, 0]} rotation={[Math.PI, 0, 0]} material={materials.arrow}>
      <coneGeometry args={[0.065, 0.16, 12]} />
    </mesh>)}
    <group ref={packet}>
      <mesh geometry={packetGeometry} material={materials.packet} position={[0, 0.035, 0]}>
        <Edges threshold={20} color="#f0f0f0" />
      </mesh>
    </group>
    <mesh ref={pulse} rotation={[-Math.PI / 2, 0, 0]} material={materials.pulse}>
      <ringGeometry args={[0.42, 0.46, 48]} />
    </mesh>
  </>;
}

// ---------------------------------------------------------------- annotations

function Annotation({ layer, state, checks, width, compact, portal }: {
  portal: Portal;
  layer: (typeof LAYERS)[number];
  state: "idle" | "active" | "done";
  checks: number;
  width: number;
  compact: boolean;
}) {
  const anchor = new Vector3(0, layer.y, 0).addScaledVector(screenRight, LABEL_X);
  const leaderEnd = anchor.clone().addScaledVector(screenRight, -0.12);
  return <>
    <Line points={[at(layer.edge), leaderEnd]} color={state === "active" ? "#bdbdbd" : "#3d3d3d"} lineWidth={1} />
    <mesh position={at(layer.edge)}>
      <sphereGeometry args={[0.035, 10, 10]} />
      <meshBasicMaterial color={state === "active" ? "#ffffff" : "#6a6a6a"} />
    </mesh>
    <Html portal={portal as RefObject<HTMLElement>} position={anchor} zIndexRange={[4, 0]} style={{ pointerEvents: "none" }}>
      <div className="arch-note" data-state={state} data-compact={compact || undefined} style={{ width }}>
        <p className="arch-note-title"><span>{layer.index}</span>{layer.title}</p>
        {!compact && <p className="arch-note-body">{layer.body}</p>}
        {!compact && layer.id === "program" && <ul className="arch-checks">
          {CHECKS.map((label, i) => <li key={label} data-on={i < checks ? "true" : undefined}>{label}</li>)}
        </ul>}
      </div>
    </Html>
  </>;
}

function SideTag({ position, title, body, offsetY, portal }: { position: Vec3; title: string; body: string; offsetY: number; portal: Portal }) {
  return <Html portal={portal as RefObject<HTMLElement>} position={[position[0], position[1] + offsetY, position[2]]} zIndexRange={[4, 0]} style={{ pointerEvents: "none" }}>
    <div className="arch-tag arch-tag-hang"><p>{title}</p><span>{body}</span></div>
  </Html>;
}

// ---------------------------------------------------------------- rig

function Rig({ compact, reduced, pointer, onStep, portal }: Omit<SceneProps, "active"> & { portal: Portal }) {
  const { size, camera, invalidate } = useThree();
  const clock: Clock = useRef({ time: reduced ? STATIC_TIME : 0, phases: phases(reduced ? STATIC_TIME : 0) });
  const [step, setStep] = useState(() => stepAt(clock.current.time));
  const [checks, setChecks] = useState(0);
  const view = viewport(size.width, size.height, compact);
  const toward = useMemo(() => new Vector3(...VIEW.toward), []);
  const up = useMemo(() => new Vector3(...VIEW.up), []);
  const target = useMemo(() => new Vector3(), []);
  const smooth = useRef({ x: 0, y: 0 });

  useEffect(() => { onStep(step); }, [step, onStep]);
  useEffect(() => { invalidate(); }, [size.width, size.height, invalidate]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const c = clock.current;
    if (!reduced) c.time = (c.time + dt) % CYCLE;
    c.phases = phases(c.time);
    const next = stepAt(c.time);
    if (next !== step) setStep(next);
    const count = c.phases.checks.filter((v) => v > 0.5).length;
    if (count !== checks) setChecks(count);

    // camera: fixed composition with a slow breathing drift and gentle pointer parallax
    const cam = camera as OrthoCamera;
    const drift = reduced ? 0 : Math.sin(c.time / CYCLE * Math.PI * 2) * 0.018;
    smooth.current.x = MathUtils.damp(smooth.current.x, reduced ? 0 : pointer.current?.x ?? 0, 3, dt);
    smooth.current.y = MathUtils.damp(smooth.current.y, reduced ? 0 : pointer.current?.y ?? 0, 3, dt);
    const yaw = drift + smooth.current.x * 0.05;
    const pitch = smooth.current.y * -0.03;
    const cx = (size.width / 2 - view.originX) / view.zoom;
    const cy = (view.originY - size.height / 2) / view.zoom;
    target.copy(screenRight).multiplyScalar(cx).addScaledVector(up, cy);
    const direction = toward.clone().applyAxisAngle(new Vector3(0, 1, 0), yaw).applyAxisAngle(screenRight, pitch);
    cam.position.copy(target).addScaledVector(direction, 30);
    cam.up.set(0, 1, 0);
    cam.lookAt(target);
    if (cam.zoom !== view.zoom) { cam.zoom = view.zoom; cam.updateProjectionMatrix(); }
  }, -1);

  const layerState = (id: LayerId): "idle" | "active" | "done" => {
    if (reduced) return "active";
    const order: LayerId[] = ["browser", "falcon", "program", "vault"];
    const current = ["browser", "falcon", "program", "program", "vault", "vault"][step] as LayerId;
    const a = order.indexOf(id);
    const b = order.indexOf(current);
    return a === b ? "active" : a < b ? "done" : "idle";
  };
  const labelWidth = Math.max(120, Math.min(compact ? 190 : 236, size.width - (view.originX + LABEL_X * view.zoom) - 6));

  return <>
    <OrthographicCamera makeDefault position={[10, 6, 10]} near={0.1} far={80} zoom={view.zoom} />
    <ambientLight intensity={0.7} />
    <directionalLight position={[-4, 9, 6]} intensity={2.8} />
    <directionalLight position={[6, 3, -2]} intensity={1.1} />
    <Environment resolution={64} frames={1}>
      <Lightformer form="rect" intensity={2.2} color="#ffffff" position={[0, 6, 4]} scale={[10, 2, 1]} rotation={[Math.PI / 3, 0, 0]} />
      <Lightformer form="rect" intensity={0.8} color="#ffffff" position={[-6, 1, 2]} scale={[2, 8, 1]} rotation={[0, Math.PI / 2, 0]} />
      <Lightformer form="rect" intensity={0.5} color="#ffffff" position={[6, -2, -4]} scale={[4, 4, 1]} rotation={[0, -Math.PI / 2, 0]} />
    </Environment>
    <BrowserLayer clock={clock} compact={compact} active={layerState("browser") === "active"} />
    <FalconLayer clock={clock} compact={compact} active={layerState("falcon") === "active"} />
    <ProgramLayer clock={clock} active={layerState("program") === "active"} />
    <VaultLayer clock={clock} active={layerState("vault") === "active"} />
    <DataPath clock={clock} />
    <FeePayer clock={clock} />
    {LAYERS.map((layer) => <Annotation key={layer.id} layer={layer} state={layerState(layer.id)} checks={checks} width={labelWidth} compact={compact} portal={portal} />)}
    <SideTag portal={portal} position={FEE_PAYER} offsetY={TAG_OFFSET.feePayer} title={compact ? "Fee payer" : "Fee payer · Ed25519"} body={compact ? "Fees only" : "Pays fees. No vault authority."} />
    <SideTag portal={portal} position={RECIPIENT} offsetY={TAG_OFFSET.recipient} title="Recipient" body="Receives SOL" />
  </>;
}

export default function ArchitectureScene(props: SceneProps) {
  const [ready, setReady] = useState(false);
  const [lost, setLost] = useState(false);
  // A stable DOM target for drei <Html>; without it Html remounts its React root once the canvas connects.
  const labels = useRef<HTMLDivElement>(null);
  if (lost) return null;
  return <div className="arch-canvas" data-ready={ready ? "true" : "false"} aria-hidden="true">
    <Canvas
      frameloop={props.reduced ? "demand" : props.active ? "always" : "never"}
      dpr={[1, props.compact ? 1.5 : 2]}
      gl={{ alpha: true, premultipliedAlpha: true, antialias: true, powerPreference: "low-power" }}
      fallback={null}
      onCreated={({ gl }) => {
        gl.setClearColor(0x000000, 0); // transparent: the page background shows through unchanged
        gl.domElement.addEventListener("webglcontextlost", () => setLost(true));
        setReady(true);
      }}
    >
      <Rig compact={props.compact} reduced={props.reduced} pointer={props.pointer} onStep={props.onStep} portal={labels} />
    </Canvas>
    <div ref={labels} className="arch-labels" />
  </div>;
}
