# Falqon launch film

A 54-second mainnet launch film, composed separately at 1920×1080 and 1080×1920. The Remotion project is isolated in `remotion/` with Remotion 4.0.548 pinned. Heavy captures, intermediates, and MP4s stay in ignored `work/` and `output/` directories.

## 1. Capture the real product

The capture script uses clean incognito Chromium contexts and the live mainnet site. It records marketing, local wallet creation, concealed passwords, encrypted-backup verification, an unfunded vault address, the real confirmed withdrawal `Z6AW947i…DX9`, and public source. It does not fund a vault or submit a transaction. Solscan's bot challenge is excluded; the verified-build scene uses the successful OtterSec verification response documented in `handoff.md`.

```bash
~/.nvm/versions/node/v24.22.3/bin/node media/launch/capture.mjs
```

Optional environment: `FALQON_PLAYWRIGHT_MODULE` and `FALQON_CAPTURE_URL`. Set it to your local Playwright module path if `playwright` is not installed in this repository. Temporary backup downloads are deleted in `finally`; no password, backup contents, filesystem picker, private key, browser profile, or RPC credential is captured.

## 2. Generate Bella narration

Approve `narration.txt`, inject the authorized Cloudflare configuration, and set the Gateway ID. Do not print or commit these values.

```bash
set -a; . ./.dev.vars; set +a
export CLOUDFLARE_AI_GATEWAY_ID=default
node media/launch/narrate.mjs --approved
```

The script caches `work/narration.mp3` and never overwrites it. After generation, review the actual audio and run `node media/launch/align-narration.mjs` to align `captions.json` against the cached Whisper word timestamps. Do not substitute another voice.

## 3. Original soundtrack and captions

```bash
node media/launch/music.mjs
node media/launch/generate-captions.mjs
```

`Short Vector` is original procedural synthesis with no third-party samples. See `MUSIC.md` for its commercial-use licence and source. The same score includes restrained synthesized hits and UI ticks.

## 4. Render both final cuts

```bash
bash media/launch/render.sh
```

For a landscape-only delivery, run `bash media/launch/render.sh 16x9`, then `node media/launch/verify-output.mjs 16x9`. Use `node media/launch/verify-output.mjs both` to verify both cuts.

If the environment blocks local HTTP listeners, the same compositions can render from a local bundle using an installed Playwright Chromium headless shell.

```bash
FALQON_OFFLINE_RENDER=1 FALQON_BROWSER_EXECUTABLE=/path/to/chrome-headless-shell \
  bash media/launch/render.sh 16x9
```

Set `FALQON_PLAYWRIGHT_MODULE` if Playwright is installed somewhere other than the capture script's default path.

The script renders both Remotion compositions, mixes narration and ducked music, applies two-pass loudness normalization to −14 LUFS integrated, exports H.264 High/AAC 48 kHz MP4s, creates 1280×720 and 1080×1350 thumbnails, and runs metadata/duration checks. Outputs:

- `output/falqon-launch-16x9.mp4`
- `output/falqon-launch-9x16.mp4`
- `output/narration.mp3`
- `output/captions-16x9.srt` and `output/captions-9x16.srt`
- `output/thumbnail.png` and `output/thumbnail-portrait.png`

For visual development, run `pnpm --dir media/launch/remotion studio`. All on-screen product states and transaction evidence must remain real. Do not publish to X from this pipeline.
