import { Config } from "@remotion/cli/config";
import { createRequire } from "node:module";

const require = createRequire(__filename);
let browser = process.env.FALQON_BROWSER_EXECUTABLE;
if (!browser) {
  try { browser = require(process.env.FALQON_PLAYWRIGHT_MODULE ?? "playwright").chromium.executablePath(); } catch { }
}
if (browser) Config.setBrowserExecutable(browser);
Config.setVideoImageFormat("jpeg");
Config.setOverwriteOutput(true);
Config.setConcurrency(4);
