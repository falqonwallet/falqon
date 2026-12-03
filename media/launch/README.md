# Launch video production

Status as of 4 December 2026. Draft narration, provisional captions, a draft thumbnail and a render pipeline are available. Exact captions, real captures, source publication, music, narration, final thumbnail and MP4s depend on a verified devnet flow, reviewed inputs and authorization to generate narration. This folder contains no fabricated demo evidence.

| Timing | Landscape and portrait compositions |
| --- | --- |
| 0–6s | Falcon authorization diagram framed around the local key. Use the experimental disclosure in-frame. |
| 6–13s | Show the Ed25519 and Falcon-512 comparison rows with readable labels. |
| 13–24s | Capture browser wallet creation and the verified backup status. Mask the password field and any file-system picker. |
| 24–31s | Capture the real test SOL deposit and confirmed vault balance. |
| 31–42s | Review a withdrawal, sign it locally and show confirmation. |
| 42–50s | Open the transaction on Solana Explorer. Include public source when verified. |
| 50–55s | Brand mark, tagline, wallet CTA and devnet / experimental / unaudited disclosure. |

1. After live verification, record a dedicated throwaway test wallet. Compose at 1920×1080 and separately at 1080×1920. Keep secret inputs, encrypted backup files, environment, browser profiles and account keys outside the capture.
2. Confirm the account and gateway setting names against the authorised production configuration. Approve the script before sending it to the provider. Run `node media/launch/narrate.mjs --approved` with the authorized values injected into that process. The script uses the configured Bella voice through the [Cloudflare AI Gateway ElevenLabs endpoint](https://developers.cloudflare.com/ai-gateway/usage/providers/elevenlabs/) and caches the narration locally.
3. Review voice timing and pronunciation. Prepare exact captions in `work/subtitles.srt`. Obtain a soundtrack licensed for X and website distribution. Record the source URL, license terms and attribution in `work/licenses.md`. Mix licensed SFX into the music bed at low level if needed.
4. Save the separately edited cuts as `work/landscape.mov` and `work/portrait.mov`, and the licensed music bed as `work/music.wav`. Run `media/launch/render.sh`. Review each MP4 for text size, frame placement, real transaction evidence, duration and narration levels. Export a thumbnail from a reviewed frame and place it in `output/`.
