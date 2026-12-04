import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { finished } from "node:stream/promises";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.FALQON_PLAYWRIGHT_MODULE ?? "playwright",
);
const executablePath = process.env.FALQON_BROWSER_EXECUTABLE;
if (!executablePath) throw new Error("Set FALQON_BROWSER_EXECUTABLE to a Chromium headless shell");

const format = process.argv[2];
const layouts = {
  "16x9": { id: "Launch-16x9", width: 1920, height: 1080, video: "landscape.mov" },
  "9x16": { id: "Launch-9x16", width: 1080, height: 1920, video: "portrait.mov" },
  "4x5": { id: "Thumbnail-4x5", width: 1080, height: 1350 },
};
const configUrl = process.argv[3] ? pathToFileURL(resolve(process.argv[3])) : null;
const config = configUrl ? JSON.parse(await readFile(configUrl, "utf8")) : null;
const layout = config ? config.layouts[format] : layouts[format];
if (!layout) throw new Error("Specify 16x9, 9x16, or 4x5");

const fps = 30;
const frames = config?.frames ?? 54 * fps;
const posterFrame = config?.posterFrame ?? 1560;
const projectUrl = configUrl ?? import.meta.url;
const browser = await chromium.launch({
  executablePath,
  args: ["--single-process", "--disable-gpu", "--allow-file-access-from-files"],
});

try {
  const { id, width, height, video } = layout;
  const page = await browser.newPage({ viewport: { width, height } });
  await page.addInitScript(() => {
    // Match the renderer's environment for the pinned Remotion bundle.
    Object.assign(window, {
      remotion_puppeteerTimeout: 10000,
      remotion_isMainTab: true,
      remotion_sampleRate: 48000,
      remotion_inputProps: "{}",
      remotion_initialFrame: 0,
      remotion_attempt: 1,
      remotion_audioEnabled: false,
      remotion_videoEnabled: true,
      remotion_logLevel: "warn",
      process: { env: { NODE_ENV: "production" } },
    });
  });
  await page.goto(new URL("./work/offline-bundle/index.html", projectUrl).href);
  await page.waitForFunction(() => typeof window.remotion_setBundleMode === "function");
  await page.evaluate(({ id, width, height, fps, frames, props }) => {
    window.remotion_setBundleMode({
      type: "composition",
      compositionName: id,
      serializedResolvedPropsWithSchema: JSON.stringify(props),
      compositionDurationInFrames: frames,
      compositionFps: fps,
      compositionHeight: height,
      compositionWidth: width,
    });
  }, { id, width, height, fps, frames, props: layout.props ?? {} });

  await page.waitForFunction(() => window.remotion_renderReady && typeof window.remotion_setFrame === "function");
  const session = await page.context().newCDPSession(page);

  async function capture(frame, format) {
    await page.evaluate(({ frame, id }) => window.remotion_setFrame(frame, id, 1), { frame, id });
    await page.waitForFunction(() => window.remotion_renderReady || window.remotion_cancelledError, null, { timeout: 12000 });
    await page.evaluate(async () => {
      if (window.remotion_cancelledError) throw new Error(window.remotion_cancelledError);
      await document.fonts.ready;
    });
    const { data } = await session.send("Page.captureScreenshot", {
      format,
      ...(format === "jpeg" && { quality: 90 }),
      captureBeyondViewport: false,
    });
    return Buffer.from(data, "base64");
  }

  if (video) {
    const output = new URL(`./work/${video}`, projectUrl);
    const videoCodec = video.endsWith(".mp4")
      ? ["-c:v", "libx264", "-profile:v", "high", "-level:v", "4.2", "-preset", "fast",
          "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
      : ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuv444p10le"];
    const ffmpeg = spawn("ffmpeg", [
      "-nostdin", "-hide_banner", "-loglevel", "warning", "-y",
      "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "pipe:0",
      "-an", ...videoCodec, "-threads", "4", output.pathname,
    ], { stdio: ["pipe", "ignore", "inherit"] });
    const completion = Promise.all([finished(ffmpeg.stdin), once(ffmpeg, "close")]);
    completion.catch(() => {}); // A subsequent pipe write or the final await reports the error.
    try {
      for (let frame = layout.startFrame ?? 0; frame < frames; frame++) {
        const image = await capture(frame, "jpeg");
        if (!ffmpeg.stdin.write(image)) await Promise.race([once(ffmpeg.stdin, "drain"), completion]);
        if ((frame + 1) % 120 === 0) console.log(`${id}: ${frame + 1}/${frames} frames`);
      }
      ffmpeg.stdin.end();
      const [, [code]] = await completion;
      if (code !== 0) throw new Error(`FFmpeg ProRes encode exited with code ${code}`);
    } finally {
      if (!ffmpeg.stdin.writableEnded) ffmpeg.stdin.destroy();
    }
  }

  const thumbnail = config ? layout.thumbnail
    : format === "16x9" ? "./work/thumbnail-large.png"
    : format === "4x5" ? "./output/thumbnail-portrait.png" : undefined;
  if (thumbnail) {
    await writeFile(new URL(thumbnail, projectUrl), await capture(posterFrame, "png"));
  }
} finally {
  await browser.close();
}
