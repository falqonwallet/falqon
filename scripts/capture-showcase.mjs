// Captures real wallet screens for the homepage showcase (public/showcase/*.png).
// Rerun after significant wallet UI changes:
//   FALQON_SHOWCASE_BACKUP=/path/to/falqon-backup.json FALQON_SHOWCASE_PASSWORD=... pnpm showcase
// Uses a funded throwaway wallet on the configured network (devnet recommended). Nothing is sent;
// the send screen stops at the review step. Never point this at a wallet holding meaningful funds.
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.FALQON_PLAYWRIGHT_MODULE ?? "playwright");
const base = process.env.FALQON_SHOWCASE_URL ?? "http://localhost:5173";
const backup = process.env.FALQON_SHOWCASE_BACKUP;
const password = process.env.FALQON_SHOWCASE_PASSWORD;
const recipient = process.env.FALQON_SHOWCASE_RECIPIENT ?? "BcPqEPYNnxZ5nY55MT7rovGmc29Lb8bwUC2UrpjvYbaJ";
if (!backup || !password) throw new Error("Set FALQON_SHOWCASE_BACKUP and FALQON_SHOWCASE_PASSWORD.");

const out = new URL("../public/showcase/", import.meta.url);
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));

// Hide the marketing chrome so the capture shows only the app. CSSOM edits are allowed by the CSP.
const appOnly = () => page.evaluate(() => {
  for (const selector of [".site-head", ".site-footer", ".skip"]) {
    document.querySelectorAll(selector).forEach((element) => { element.style.display = "none"; });
  }
  window.scrollTo(0, 0);
});
const shot = async (name) => {
  await appOnly();
  await page.waitForTimeout(600);
  await page.screenshot({ path: new URL(`${name}.png`, out).pathname });
  console.log(`saved public/showcase/${name}.png`);
};

await page.goto(`${base}/wallet`);
await page.getByRole("button", { name: "Restore from backup" }).click();
await page.locator('input[type="file"]').setInputFiles(backup);
await page.locator('input[name="password"]').fill(password);
await page.getByRole("button", { name: "Restore wallet" }).click();
await page.getByText("Protected by Falcon-512").waitFor({ timeout: 90_000 });
await page.locator(".w-tx").first().waitFor({ timeout: 60_000 });
await page.waitForFunction(() => document.querySelector(".w-total")?.textContent?.includes("$"), null, { timeout: 30_000 }).catch(() => {});
await shot("portfolio");

await page.getByRole("button", { name: "Receive" }).click();
await page.locator(".w-receive img").waitFor();
await shot("receive");
await page.getByRole("button", { name: "Close" }).click();

await page.getByRole("button", { name: "Send", exact: true }).click();
await page.locator('input[name="to"]').fill(recipient);
await page.locator('input[name="amount"]').fill("0.05");
await page.getByRole("button", { name: "Review" }).click();
await page.getByRole("heading", { name: "Confirm" }).waitFor();
await shot("send");
await page.getByRole("button", { name: "Close" }).click();

await page.getByRole("button", { name: "Settings" }).click();
await shot("security");

if (errors.length) throw new Error(`Page errors: ${errors.join(" | ")}`);
await browser.close();
