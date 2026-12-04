import { spawn } from "node:child_process";
import { access, rename } from "node:fs/promises";

const run = (args) => new Promise((resolve, reject) => {
  const child = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  child.on("error", reject);
  child.on("close", (code) => code === 0 ? resolve({ stdout, stderr }) : reject(new Error(stderr)));
});

const directory = new URL("./work/", import.meta.url);
await access(new URL("narration.mp3", directory));
await access(new URL("music.wav", directory));
const filter = "[0:a]aresample=48000,apad=whole_dur=54,asplit=2[voice][trigger];[1:a]aresample=48000,volume=0.20,afade=t=out:st=52.25:d=1.75[music];[music][trigger]sidechaincompress=threshold=0.02:ratio=6:attack=15:release=280[ducked];[voice][ducked]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.94:latency=true[mix]";
await run(["-hide_banner", "-y", "-i", new URL("narration.mp3", directory).pathname, "-i", new URL("music.wav", directory).pathname, "-filter_complex", filter, "-map", "[mix]", "-t", "54", "-c:a", "pcm_s24le", new URL("premix.wav", directory).pathname]);
const analysis = await run(["-hide_banner", "-i", new URL("premix.wav", directory).pathname, "-af", "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"]);
const matches = [...analysis.stderr.matchAll(/\{\s*"input_i"[\s\S]*?\}/g)];
if (!matches.length) throw new Error("Could not read first-pass loudness measurements");
const measured = JSON.parse(matches.at(-1)[0]);
const correction = `loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true:print_format=summary`;
const normalized = new URL("normalized.wav", directory);
const final = new URL("mix.wav", directory);
await run(["-hide_banner", "-y", "-i", new URL("premix.wav", directory).pathname, "-af", correction, "-t", "54", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s24le", normalized.pathname]);

async function measure(file) {
  const { stderr } = await run(["-hide_banner", "-i", file.pathname, "-af", "ebur128=peak=true", "-f", "null", "-"]);
  const integrated = Number([...stderr.matchAll(/I:\s+(-?\d+\.\d) LUFS/g)].at(-1)?.[1]);
  const peak = Number([...stderr.matchAll(/Peak:\s+(-?\d+\.\d) dBFS/g)].at(-1)?.[1]);
  if (!Number.isFinite(integrated) || !Number.isFinite(peak)) throw new Error("Could not measure normalized audio");
  return { integrated, peak };
}

const first = await measure(normalized);
const gain = Math.min(-14 - first.integrated, -1.5 - first.peak);
if (Math.abs(gain) > 0.05) {
  await run(["-hide_banner", "-y", "-i", normalized.pathname, "-af", `volume=${gain.toFixed(2)}dB`, "-c:a", "pcm_s24le", final.pathname]);
} else {
  await rename(normalized, final);
}
const { integrated, peak } = await measure(final);
console.log(`Final mix: ${integrated.toFixed(1)} LUFS integrated, ${peak.toFixed(1)} dBFS true peak`);
