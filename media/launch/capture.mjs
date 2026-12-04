import { randomBytes } from "node:crypto";
import { mkdir, unlink } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.FALQON_PLAYWRIGHT_MODULE ?? "playwright");
const root = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(root, "work", "captures");
const base = process.env.FALQON_CAPTURE_URL ?? "https://falqonwallet.com";
const transaction = "Z6AW947i6UpKJxyjyBbZ7oq3JftwmXMHR9xnYgZsNQav5n8YpneBLRuhA65wBCzEXSxyCYR7ydbNuvU3BMCsDX9";
const program = "sTUK4siXB7PtU3vw3qXVXhukiEPLNxKteocyj6e71W1";
const revision = "dfb19930e4d0908f7c56c220bfe486f3d10a8aeb";
await mkdir(output, { recursive: true });

const browser = await chromium.launch({ headless: true });
const errors = [];

async function settle(page, milliseconds = 1000) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(milliseconds);
}

async function shot(page, format, name, options = {}) {
  await settle(page);
  await page.screenshot({ path: path.join(output, `${format}-${name}.png`), animations: "disabled", ...options });
  console.log(`${format}/${name}`);
}

async function section(page, format, name, heading) {
  const title = page.getByRole("heading", { name: heading, exact: true }).first();
  await title.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, -92));
  await shot(page, format, name);
}

async function captureMarketing(context, format) {
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${format} marketing: ${error.message}`));
  await page.goto(base, { waitUntil: "networkidle", timeout: 90000 });
  await shot(page, format, "hero");
  await section(page, format, "quantum", "The quantum problem");
  await section(page, format, "falcon", "Falcon-512");
  const lattice = page.locator(".lattice-plot:visible").first();
  if (await lattice.count()) await shot(page, format, "lattice", { });
  await section(page, format, "comparison", "Compare wallet models");
  await section(page, format, "architecture", "System architecture");
  await section(page, format, "proof", "Don't trust. Verify.");
  await page.close();
}

async function captureOnboarding(context, format) {
  const page = await context.newPage();
  const password = randomBytes(24).toString("base64url");
  let downloadedPath;
  page.on("pageerror", (error) => errors.push(`${format} wallet: ${error.message}`));
  try {
    await page.goto(`${base}/wallet`, { waitUntil: "networkidle", timeout: 90000 });
    await page.getByRole("button", { name: "Create wallet", exact: true }).click();
    await page.getByRole("heading", { name: "Create your wallet" }).waitFor();
    await shot(page, format, "wallet-create");
    await page.locator('input[name="password"]').fill(password);
    await page.locator('input[name="confirm"]').fill(password);
    if (await page.locator('input[name="password"]').getAttribute("type") !== "password") throw new Error("Password field is not concealed");
    await shot(page, format, "wallet-password");
    await page.getByRole("button", { name: "Create wallet", exact: true }).click();
    await page.getByRole("heading", { name: "Save your backup" }).waitFor({ timeout: 120000 });
    await shot(page, format, "wallet-backup");
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download", exact: true }).click();
    const download = await downloadPromise;
    downloadedPath = await download.path();
    if (!downloadedPath) throw new Error("Backup download has no local path");
    await page.locator('input[type="file"]').setInputFiles(downloadedPath);
    await page.locator('input[name="password"]').fill(password);
    if (await page.locator('input[name="password"]').getAttribute("type") !== "password") throw new Error("Backup password field is not concealed");
    await shot(page, format, "wallet-backup-check");
    await page.getByRole("button", { name: "Check backup", exact: true }).click();
    await page.getByText("Backup verified. Your wallet is ready.").waitFor({ timeout: 120000 });
    await page.getByText("Waiting for your first deposit").waitFor({ timeout: 90000 });
    await shot(page, format, "wallet-dashboard");
    const receive = page.locator("#receive");
    await receive.scrollIntoViewIfNeeded();
    await shot(page, format, "wallet-receive");
  } finally {
    await page.close();
    if (downloadedPath) await unlink(downloadedPath).catch(() => {});
  }
}

async function captureEvidence(context, format) {
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${format} evidence: ${error.message}`));
  const pages = [
    ["explorer", `https://explorer.solana.com/tx/${transaction}`, 12000],
    ["solscan", `https://solscan.io/account/${program}`, 12000],
    ["source", `https://github.com/falqonwallet/falqon/blob/${revision}/programs/falqon-vault/src/lib.rs`, 5000],
  ];
  for (const [name, url, delay] of pages) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 90000 });
      await shot(page, format, name);
      await page.waitForTimeout(delay);
      await shot(page, format, `${name}-settled`);
    } catch (error) {
      errors.push(`${format} ${name}: ${error.message}`);
    }
  }
  await page.close();
}

try {
  for (const format of ["landscape", "portrait"]) {
    const portrait = format === "portrait";
    const context = await browser.newContext({
      viewport: portrait ? { width: 540, height: 960 } : { width: 1920, height: 1080 },
      deviceScaleFactor: portrait ? 4 : 2,
      reducedMotion: "reduce",
      colorScheme: "dark",
      locale: "en-US",
      acceptDownloads: true,
    });
    await captureMarketing(context, format);
    await captureOnboarding(context, format);
    await captureEvidence(context, format);
    await context.close();
  }
} finally {
  await browser.close();
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
}
