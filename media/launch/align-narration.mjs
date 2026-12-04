import { readFile, writeFile } from "node:fs/promises";

const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_AI_TOKEN: token } = process.env;
if (!account || !token) throw new Error("Missing Cloudflare AI configuration");
const wordsUrl = new URL("./work/words.json", import.meta.url);
let words = await readFile(wordsUrl, "utf8").then(JSON.parse).catch(() => null);
if (!words) {
  const audio = (await readFile(new URL("./work/narration.mp3", import.meta.url))).toString("base64");
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run`, {
    method: "POST",
    signal: AbortSignal.timeout(180000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "cf-aig-gateway-id": process.env.CLOUDFLARE_AI_GATEWAY_ID ?? "default" },
    body: JSON.stringify({ model: "@cf/openai/whisper-large-v3-turbo", input: { audio, language: "en" } }),
  });
  const data = await response.json().catch(() => ({}));
  const result = data.result?.result ?? data.result;
  if (!response.ok || data.result?.state === "Failed" || !result) throw new Error(data.result?.error?.message ?? data.errors?.[0]?.message ?? `HTTP ${response.status}`);
  words = (result.segments?.flatMap((segment) => segment.words ?? []) ?? result.words ?? []).map((word) => ({ text: word.word.trim(), start: word.start, end: word.end })).filter((word) => word.text && word.end > word.start);
  if (!words.length) throw new Error("Whisper returned no word timestamps");
  await writeFile(wordsUrl, JSON.stringify(words, null, 2) + "\n");
}
const joined = [];
for (let index = 0; index < words.length; index++) {
  const word = { ...words[index] };
  if (word.text === "elliptic" && words[index + 1]?.text === "curve") {
    word.text = "elliptic-curve";
    word.end = words[++index].end;
  } else while (words[index + 1]?.text.startsWith("-")) {
    word.text += words[index + 1].text;
    word.end = words[++index].end;
  }
  joined.push(word);
}
words = joined;
const captions = JSON.parse(await readFile(new URL("./captions.json", import.meta.url), "utf8"));
let cursor = 0;
for (const caption of captions) {
  const count = caption.text.split(" ").length;
  const spoken = words.slice(cursor, cursor + count);
  if (spoken.length !== count) throw new Error(`Word count mismatch at caption: ${caption.text}`);
  caption.start = spoken[0].start;
  caption.end = spoken.at(-1).end;
  caption.wordTimes = caption.text.split(" ").map((text, index) => ({ text, start: spoken[index].start, end: spoken[index].end }));
  cursor += count;
}
if (cursor !== words.length) throw new Error(`Transcription has ${words.length} words; script uses ${cursor}`);
await writeFile(new URL("./captions.json", import.meta.url), JSON.stringify(captions, null, 2) + "\n");
console.log(`Aligned ${cursor} words across ${captions.length} captions; speech ${words[0].start.toFixed(2)}–${words.at(-1).end.toFixed(2)} s`);
console.log(words.map((word) => word.text).join(" "));
