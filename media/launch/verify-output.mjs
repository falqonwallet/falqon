import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { spawnSync } from "node:child_process";

const format = process.argv[2] ?? "16x9";
assert(["16x9", "both"].includes(format), "Specify 16x9 or both");
const expected = new Map([["falqon-launch-16x9.mp4", [1920, 1080]]]);
if (format === "both") expected.set("falqon-launch-9x16.mp4", [1080, 1920]);
for (const [name, [width, height]] of expected) {
  const url = new URL(`./output/${name}`, import.meta.url);
  const result = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,profile,width,height,r_frame_rate,sample_rate,channels:format=duration", "-of", "json", url.pathname], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const metadata = JSON.parse(result.stdout);
  const video = metadata.streams.find((stream) => stream.codec_name === "h264");
  const audio = metadata.streams.find((stream) => stream.codec_name === "aac");
  assert(video && audio, `${name}: missing H.264 video or AAC audio`);
  assert.equal(video.width, width); assert.equal(video.height, height);
  assert.equal(video.profile, "High"); assert.equal(video.r_frame_rate, "30/1");
  assert.equal(audio.sample_rate, "48000"); assert.equal(audio.channels, 2);
  assert(Math.abs(Number(metadata.format.duration) - 54) < 0.1, `${name}: not 54 seconds`);
  assert((await stat(url)).size > 1000000, `${name}: unexpectedly small`);
  const loudness = spawnSync("ffmpeg", ["-hide_banner", "-i", url.pathname, "-map", "0:a:0", "-af", "ebur128=peak=true", "-f", "null", "-"], { encoding: "utf8" });
  assert.equal(loudness.status, 0, loudness.stderr);
  const integrated = [...loudness.stderr.matchAll(/I:\s+(-?\d+\.\d) LUFS/g)].at(-1)?.[1];
  const truePeak = [...loudness.stderr.matchAll(/Peak:\s+(-?\d+\.\d) dBFS/g)].at(-1)?.[1];
  assert(integrated && Math.abs(Number(integrated) + 14) <= 0.2, `${name}: expected −14 LUFS, got ${integrated}`);
  assert(truePeak && Number(truePeak) <= -0.9, `${name}: true peak ${truePeak} dBFS`);
  console.log(`${name}: ${width}×${height}, 30 fps, H.264 High, AAC 48 kHz stereo, 54.0 s, ${integrated} LUFS, ${truePeak} dBFS true peak`);
}
const files = ["narration.mp3", "captions-16x9.srt", "thumbnail.png", "MUSIC.md"];
const thumbnails = [["thumbnail.png", 1280, 720]];
if (format === "both") {
  files.push("captions-9x16.srt", "thumbnail-portrait.png");
  thumbnails.push(["thumbnail-portrait.png", 1080, 1350]);
}
for (const name of files) {
  assert((await stat(new URL(`./output/${name}`, import.meta.url))).size > 0, `Missing ${name}`);
}
for (const [name, width, height] of thumbnails) {
  const result = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "default=nw=1:nk=1", new URL(`./output/${name}`, import.meta.url).pathname], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim().split(/\s+/).join("x"), `${width}x${height}`, `${name}: wrong dimensions`);
}
const landscapeCaptions = await readFile(new URL("./output/captions-16x9.srt", import.meta.url), "utf8");
assert(!/devnet|test SOL/i.test(landscapeCaptions), "Legacy devnet caption remains");
console.log("All launch deliverables passed structural checks.");
