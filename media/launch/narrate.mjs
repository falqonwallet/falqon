import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

if (!process.argv.includes("--approved")) throw new Error("Narration requires explicit approval before using the gateway.");
const settings = [
  "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_AI_GATEWAY_ID", "CLOUDFLARE_AI_GATEWAY_TOKEN", "ELEVEN_LABS_API_KEY",
];
for (const name of settings) {
  if (!process.env[name]) throw new Error(`Missing ${name}`);
}
const voice = process.env.ELEVEN_LABS_VOICE_ID_FEMALE_BRITISH_BELLA_2 ?? process.env.ELEVEN_LABS_VOICE_ID_FEMALE_BRITISH_BELLA;
if (!voice) throw new Error("Missing configured Bella voice ID.");
const directory = new URL("./work/", import.meta.url);
const output = new URL("narration.mp3", directory);
await mkdir(directory, { recursive: true });
const cached = await readFile(output).catch((error) => {
  if (error.code !== "ENOENT") throw error;
  return null;
});
if (cached) {
  console.log(`Using cached narration ${fileURLToPath(output)}`);
} else {
  const { CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_AI_GATEWAY_ID, CLOUDFLARE_AI_GATEWAY_TOKEN, ELEVEN_LABS_API_KEY } = process.env;
  const route = [CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_AI_GATEWAY_ID, "elevenlabs", "v1", "text-to-speech", voice].map(encodeURIComponent).join("/");
  const response = await fetch(`https://gateway.ai.cloudflare.com/v1/${route}?output_format=mp3_44100_128`, {
    method: "POST",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      "cf-aig-authorization": `Bearer ${CLOUDFLARE_AI_GATEWAY_TOKEN}`,
      "xi-api-key": ELEVEN_LABS_API_KEY,
      "cf-aig-no-wholesale": "true",
      "cf-aig-collect-log-payload": "false",
    },
    body: JSON.stringify({
      model_id: "eleven_multilingual_v2",
      text: (await readFile(new URL("./narration.txt", import.meta.url), "utf8")).trim(),
    }),
  });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("audio/")) {
    throw new Error(`Cloudflare AI Gateway returned HTTP ${response.status} without audio.`);
  }
  await writeFile(output, new Uint8Array(await response.arrayBuffer()), { flag: "wx" });
  console.log(`Saved narration ${fileURLToPath(output)}`);
}
