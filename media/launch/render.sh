#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p output
for file in work/landscape.mov work/portrait.mov work/narration.mp3 work/music.wav work/subtitles.srt work/licenses.md; do
  [[ -s "$file" ]] || { echo "Missing reviewed input $file" >&2; exit 1; }
done
for format in landscape portrait; do
  if [[ "$format" == "landscape" ]]; then expected=1920x1080; else expected=1080x1920; fi
  input="work/$format.mov"
  dimensions="$(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=s=x:p=0 "$input")"
  [[ "$dimensions" == "$expected" ]] || { echo "Expected $expected for $input, got $dimensions" >&2; exit 1; }
  duration="$(ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "$input")"
  awk -v d="$duration" 'BEGIN{exit !(d>=45 && d<=60)}' || { echo "Cut must be 45–60 seconds" >&2; exit 1; }
  ffmpeg -hide_banner -n -i "$input" -i work/narration.mp3 -stream_loop -1 -i work/music.wav \
    -filter_complex '[1:a]volume=1.0,asplit=2[voice][trigger];[2:a]volume=0.16[music];[music][trigger]sidechaincompress=threshold=0.02:ratio=6:attack=15:release=280[duck];[voice][duck]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.92[audio]' \
    -map 0:v:0 -map '[audio]' -t "$duration" -c:v libx264 -pix_fmt yuv420p -crf 18 -c:a aac -b:a 192k -movflags +faststart "output/falqon-$format.mp4"
done
cp work/subtitles.srt output/falqon.srt
cp work/narration.mp3 output/narration.mp3
cp work/licenses.md output/licenses.md
