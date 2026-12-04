#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
NODE="${FALQON_NODE:-$HOME/.nvm/versions/node/v24.22.3/bin/node}"
export PATH="$(dirname "$NODE"):$PATH"
case "${1:-both}" in
  16x9) formats=(16x9) ;;
  both) formats=(16x9 9x16) ;;
  *) echo "Usage: bash render.sh [16x9|both]" >&2; exit 2 ;;
esac

for command in ffmpeg ffprobe pnpm; do command -v "$command" >/dev/null || { echo "Missing $command" >&2; exit 1; }; done
[[ -s work/narration.mp3 ]] || { echo "Missing reviewed work/narration.mp3; run narrate.mjs after gateway authorization" >&2; exit 1; }
[[ -d work/captures ]] || { echo "Missing captures; run capture.mjs" >&2; exit 1; }
mkdir -p output work
"$NODE" music.mjs
"$NODE" generate-captions.mjs "${1:-both}"
ln -sfn ../../work/captures remotion/public/captures
ln -sfn ../../../../public/fonts remotion/public/fonts

if [[ "${FALQON_OFFLINE_RENDER:-0}" == 1 ]]; then
  pnpm --dir remotion exec remotion bundle src/index.ts --out-dir=../work/offline-bundle --disable-git-source
  "$NODE" render-offline.mjs 16x9
  if [[ ${#formats[@]} == 2 ]]; then
    "$NODE" render-offline.mjs 9x16
    "$NODE" render-offline.mjs 4x5
  fi
else
  pnpm --dir remotion exec remotion render src/index.ts Launch-16x9 ../work/landscape.mov --codec=prores --prores-profile=4444 --pixel-format=yuv444p10le
  pnpm --dir remotion exec remotion still src/index.ts Launch-16x9 ../work/thumbnail-large.png --frame=1560
  if [[ ${#formats[@]} == 2 ]]; then
    pnpm --dir remotion exec remotion render src/index.ts Launch-9x16 ../work/portrait.mov --codec=prores --prores-profile=4444 --pixel-format=yuv444p10le
    pnpm --dir remotion exec remotion still src/index.ts Thumbnail-4x5 ../output/thumbnail-portrait.png --frame=1560
  fi
fi
"$NODE" mix-audio.mjs

for format in "${formats[@]}"; do
  if [[ "$format" == 16x9 ]]; then input=work/landscape.mov; expected=1920x1080; else input=work/portrait.mov; expected=1080x1920; fi
  dimensions="$(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of default=nw=1:nk=1 "$input" | paste -sd x -)"
  [[ "$dimensions" == "$expected" ]] || { echo "Expected $expected, got $dimensions" >&2; exit 1; }
  ffmpeg -nostdin -hide_banner -y -i "$input" -i work/mix.wav -map 0:v:0 -map 1:a:0 -t 54 \
    -c:v libx264 -profile:v high -level:v 4.2 -preset slow -crf 18 -pix_fmt yuv420p -r 30 \
    -c:a aac -b:a 256k -ar 48000 -movflags +faststart "output/falqon-launch-$format.mp4"
done

ffmpeg -hide_banner -loglevel error -y -i work/thumbnail-large.png -vf scale=1280:720 output/thumbnail.png
cp work/narration.mp3 output/narration.mp3
cp MUSIC.md output/MUSIC.md
"$NODE" verify-output.mjs "${1:-both}"
