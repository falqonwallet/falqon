import { mkdir, readFile, writeFile } from "node:fs/promises";

const captions = JSON.parse(await readFile(new URL("./captions.json", import.meta.url), "utf8"));
const stamp = (seconds) => {
  const milliseconds = Math.round(seconds * 1000);
  const hours = Math.floor(milliseconds / 3600000);
  const minutes = Math.floor(milliseconds / 60000) % 60;
  const secs = Math.floor(milliseconds / 1000) % 60;
  const ms = milliseconds % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
};
const wrap = (text, limit) => {
  const lines = [""];
  for (const word of text.split(" ")) {
    if (`${lines.at(-1)} ${word}`.trim().length > limit && lines.at(-1)) lines.push(word);
    else lines[lines.length - 1] = `${lines.at(-1)} ${word}`.trim();
  }
  return lines.join("\n");
};
const srt = (limit) => captions.map((caption, index) => `${index + 1}\n${stamp(caption.start)} --> ${stamp(caption.end)}\n${wrap(caption.text, limit)}\n`).join("\n");
await mkdir(new URL("./output/", import.meta.url), { recursive: true });
await writeFile(new URL("./output/captions-16x9.srt", import.meta.url), srt(54));
const landscapeOnly = process.argv[2] === "16x9";
if (!landscapeOnly) await writeFile(new URL("./output/captions-9x16.srt", import.meta.url), srt(35));
console.log(`Wrote ${captions.length} caption cues for ${landscapeOnly ? "the landscape cut" : "both cuts"}.`);
