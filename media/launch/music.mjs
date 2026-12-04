import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const sampleRate = 48000;
const duration = 60;
const frames = sampleRate * duration;
const left = new Float32Array(frames);
const right = new Float32Array(frames);
let seed = 0x51a7c0de;
const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x100000000) * 2 - 1;
const midi = (note) => 440 * 2 ** ((note - 69) / 12);

function add(time, length, frequency, gain, pan = 0, kind = "sine") {
  const start = Math.floor(time * sampleRate);
  const count = Math.min(Math.floor(length * sampleRate), frames - start);
  if (start < 0 || count <= 0) return;
  let phase = 0;
  for (let i = 0; i < count; i++) {
    const t = i / sampleRate;
    const attack = Math.min(1, t / 0.012);
    const release = Math.min(1, (length - t) / Math.min(0.3, length * 0.7));
    const envelope = attack * Math.max(0, release) * Math.exp(-t / (length * 0.8));
    phase += 2 * Math.PI * frequency / sampleRate;
    const wave = kind === "triangle" ? 2 / Math.PI * Math.asin(Math.sin(phase)) : Math.sin(phase);
    const value = wave * gain * envelope;
    left[start + i] += value * Math.sqrt((1 - pan) / 2);
    right[start + i] += value * Math.sqrt((1 + pan) / 2);
  }
}

function kick(time, gain = 0.3) {
  const start = Math.floor(time * sampleRate);
  const length = Math.floor(0.32 * sampleRate);
  let phase = 0;
  for (let i = 0; i < length && start + i < frames; i++) {
    const t = i / sampleRate;
    phase += 2 * Math.PI * (42 + 75 * Math.exp(-t * 24)) / sampleRate;
    const value = Math.sin(phase) * gain * Math.exp(-t * 13);
    left[start + i] += value;
    right[start + i] += value;
  }
}

function noise(time, length, gain, pan = 0) {
  const start = Math.floor(time * sampleRate);
  const count = Math.min(Math.floor(length * sampleRate), frames - start);
  let filtered = 0;
  for (let i = 0; i < count; i++) {
    const t = i / sampleRate;
    filtered = filtered * 0.35 + random() * 0.65;
    const value = filtered * gain * Math.exp(-t * 45);
    left[start + i] += value * Math.sqrt((1 - pan) / 2);
    right[start + i] += value * Math.sqrt((1 + pan) / 2);
  }
}

const chords = [[50, 57, 60, 65], [46, 53, 57, 62], [48, 55, 58, 63], [45, 52, 57, 60]];
for (let bar = 0; bar < 30; bar++) {
  const time = bar * 2;
  const chord = chords[Math.floor(bar / 2) % chords.length];
  const section = time < 4 ? 0.35 : time < 27 ? 0.75 : time < 46 ? 1 : time < 54 ? 0.8 : 0.5;
  chord.forEach((note, index) => {
    add(time, 2.2, midi(note), 0.032 * section, (index - 1.5) * 0.25);
    add(time, 2.2, midi(note) * 1.003, 0.018 * section, (1.5 - index) * 0.2);
  });
  for (let beat = 0; beat < 4; beat++) {
    const at = time + beat * 0.5;
    if (time >= 3) kick(at, 0.26 * section);
    if (beat === 1 || beat === 3) noise(at, 0.13, 0.12 * section);
    for (let half = 0; half < 2; half++) noise(at + half * 0.25, 0.045, 0.026 * section, half ? 0.45 : -0.45);
    const bass = chord[0] - 12 + (beat === 3 ? 7 : 0);
    add(at, 0.4, midi(bass), 0.09 * section, 0, "triangle");
    if (time >= 12 && time < 54) {
      const note = chord[(beat + bar) % chord.length] + 12;
      add(at + 0.25, 0.22, midi(note), 0.034 * section, beat % 2 ? 0.35 : -0.35, "triangle");
    }
  }
}

for (const [index, time] of [0, 4.9, 8.3, 11.3, 13.6, 20.1, 27.4, 34.8, 39.2, 42.1, 46.5, 51.7, 54.1].entries()) {
  kick(time, index === 0 || time === 54.1 ? 0.48 : 0.22);
  add(time, 1.4, midi(38), 0.07, 0);
  noise(time, 0.35, 0.08);
}
for (const time of [27.7, 30.0, 33.0, 34.0, 40.5, 44.4, 48.0, 52.0]) add(time, 0.07, 1800, 0.035, 0.25);

let peak = 0;
for (let i = 0; i < frames; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
const normalization = 0.88 / Math.max(peak, 0.001);
const dataSize = frames * 4;
const wav = Buffer.alloc(44 + dataSize);
wav.write("RIFF", 0); wav.writeUInt32LE(36 + dataSize, 4); wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
wav.writeUInt32LE(sampleRate, 24); wav.writeUInt32LE(sampleRate * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34);
wav.write("data", 36); wav.writeUInt32LE(dataSize, 40);
for (let i = 0; i < frames; i++) {
  wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i] * normalization)) * 32767), 44 + i * 4);
  wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i] * normalization)) * 32767), 46 + i * 4);
}
const output = new URL("./work/music.wav", import.meta.url);
await mkdir(new URL("./work/", import.meta.url), { recursive: true });
await writeFile(output, wav);
console.log(`Short Vector — ${duration}s, ${sampleRate} Hz stereo, original procedural synthesis`);
console.log(fileURLToPath(output));
