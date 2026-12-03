import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.FALQON_PLAYWRIGHT_MODULE ?? "playwright");
const base = new URL(process.env.FALQON_BROWSER_URL ?? "http://127.0.0.1:3000");
await mkdir("test-results", { recursive: true });
const browser = await chromium.launch();
try {
  for (const [name, width, height] of [["desktop", 1440, 1000], ["mobile", 390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (event) => {
      if (event.type() === "error" && /Content Security Policy/.test(event.text())) errors.push(event.text());
    });
    for (const route of ["/", "/docs", "/wallet"]) {
      assert.equal((await page.goto(new URL(route, base).href)).status(), 200);
      const headings = await page.locator("h1").count();
      assert.equal(headings, 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
    await page.getByRole("button", { name: "Restore from backup" }).click();
    await page.getByRole("heading", { name: "Restore your wallet" }).waitFor();
    assert.equal(await page.locator('input[type="file"]').count(), 1);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: "Create wallet", exact: true }).click();
    await page.getByRole("heading", { name: "Create your wallet" }).waitFor();
    await page.screenshot({ path: `test-results/wallet-${name}.png`, fullPage: true });
    await page.goto(base.href);
    assert.equal(await page.getByRole("region", { name: "Wallet authorization comparison" }).locator("tbody tr").count(), 12);
    await page.getByText("What happens if I lose my key?").click();
    assert.equal(await page.getByText("nobody can unlock the vault", { exact: false }).isVisible(), true);
    await page.screenshot({ path: `test-results/landing-${name}.png`, fullPage: true });
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}
