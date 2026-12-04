import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

if (!process.argv.includes("--approved")) throw new Error("Narration requires explicit approval before using the gateway.");
const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_AI_TOKEN: token } = process.env;
const gateway = process.env.CLOUDFLARE_AI_GATEWAY_ID || "default";
if (!account || !token) throw new Error("Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_AI_TOKEN");
const voice = process.env.ELEVEN_LABS_VOICE_ID_FEMALE_BRITISH_BELLA_2 ?? process.env.ELEVEN_LABS_VOICE_ID_FEMALE_BRITISH_BELLA;
if (!voice) throw new Error("Missing configured Bella voice ID.");

const projectArg = process.argv.find((arg) => arg.startsWith("--project="));
const project = projectArg
  ? pathToFileURL(resolve(projectArg.slice("--project=".length)) + sep)
  : new URL("./", import.meta.url);
const directory = new URL("./work/", project);
const output = new URL("narration.mp3", directory);
await mkdir(directory, { recursive: true });
const cached = await readFile(output).catch((error) => {
  if (error.code !== "ENOENT") throw error;
  return null;
});
if (cached) {
  console.log(`Using cached narration ${fileURLToPath(output)}`);
} else {
  const text = (await readFile(new URL("./narration.txt", project), "utf8")).trim();
  const model = "elevenlabs/eleven-multilingual-v2";
  const voiceSettings = { stability: 0.38, similarity_boost: 0.8, style: 0.35, use_speaker_boost: true };
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run`, {
    method: "POST",
    signal: AbortSignal.timeout(180000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "cf-aig-gateway-id": gateway },
    body: JSON.stringify({ model, input: { text, voice_id: voice, language_code: "en", output_format: "mp3_44100_128", voice_settings: voiceSettings } }),
  });
  const data = await response.json().catch(() => ({}));
  const result = data.result?.result ?? data.result;
  if (!response.ok || data.result?.state === "Failed" || !result) {
    throw new Error(data.result?.error?.message ?? data.errors?.[0]?.message ?? `Cloudflare AI Gateway returned HTTP ${response.status}`);
  }
  if (typeof result.audio !== "string" || !result.audio.startsWith("https://")) throw new Error("The voice model did not return an HTTPS audio URL");
  const audio = await fetch(result.audio, { signal: AbortSignal.timeout(180000) });
  if (!audio.ok || !audio.headers.get("content-type")?.startsWith("audio/")) throw new Error(`Narration download failed with HTTP ${audio.status}`);
  await writeFile(output, new Uint8Array(await audio.arrayBuffer()), { flag: "wx" });
  await writeFile(new URL("narration.meta.json", directory), JSON.stringify({ route: "Cloudflare AI Gateway", gateway, model, voice_id_source: "ELEVEN_LABS_VOICE_ID_FEMALE_BRITISH_BELLA_2", voice_settings: voiceSettings, text }, null, 2) + "\n", { flag: "wx" });
  console.log(`Saved narration ${fileURLToPath(output)}`);
}
