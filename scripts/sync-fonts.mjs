import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const output = fileURLToPath(new URL("../public/fonts/", import.meta.url));
const sources = [
  ["manrope", "@fontsource-variable/manrope", "5.2.8", "manrope-latin-wght-normal.woff2"],
  ["space-grotesk", "@fontsource-variable/space-grotesk", "5.2.10", "space-grotesk-latin-wght-normal.woff2"],
  ["ibm-plex-mono", "@fontsource/ibm-plex-mono", "5.2.7", "ibm-plex-mono-latin-400-normal.woff2"],
];

await mkdir(output, { recursive: true });
await Promise.all(sources.map(async ([family, name, version, file]) => {
  const font = join(output, `${family}-latin.woff2`);
  const license = join(output, `${family}-OFL.txt`);
  if (existsSync(font) && existsSync(license)) return;
  const temporary = await mkdtemp(join(tmpdir(), "falqon-font-"));
  try {
    const archive = execFileSync("npm", [
      "pack", `${name}@${version}`, "--ignore-scripts", "--json", "--fetch-retries=0",
      "--fetch-timeout=10000", "--cache", join(temporary, "cache"), "--pack-destination", temporary,
    ], { encoding: "utf8" });
    const [{ filename }] = JSON.parse(archive);
    execFileSync("tar", ["-xf", join(temporary, filename), "-C", temporary, `package/files/${file}`, "package/LICENSE"]);
    const downloaded = await readFile(join(temporary, "package/files", file));
    if (downloaded.toString("ascii", 0, 4) !== "wOF2") throw new Error(`Invalid WOFF2 for ${family}.`);
    const terms = await readFile(join(temporary, "package/LICENSE"), "utf8");
    if (!terms.includes("SIL OPEN FONT LICENSE")) throw new Error(`OFL notice missing for ${family}.`);
    if (!existsSync(font)) {
      await writeFile(`${font}.tmp`, downloaded);
      await rename(`${font}.tmp`, font);
    }
    await writeFile(license, terms, { flag: "w" });
    console.log(`Vendored ${family} from ${name}@${version}.`);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}));
