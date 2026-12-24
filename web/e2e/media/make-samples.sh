#!/usr/bin/env bash
# U3.1 audit samples: short generated clips for the codec matrix and playback baseline.
# Output goes to web/e2e/media/samples/ (git-ignored). No real films are used.
set -euo pipefail
OUT="$(cd "$(dirname "$0")" && pwd)/samples"
mkdir -p "$OUT"
F="-hide_banner -loglevel error -y"
SRC="-f lavfi -i testsrc2=size=640x360:rate=25 -f lavfi -i sine=frequency=440 -t 20"
ffmpeg $F $SRC -c:v libx264 -pix_fmt yuv420p -g 50 -c:a aac -b:a 128k -shortest "$OUT/h264_aac.mp4"
ffmpeg $F $SRC -c:v libx264 -pix_fmt yuv420p -g 50 -c:a aac -b:a 128k -shortest "$OUT/h264_aac.mkv"
ffmpeg $F $SRC -c:v libx264 -pix_fmt yuv420p -g 50 -c:a ac3 -b:a 192k -shortest "$OUT/h264_ac3.mkv"
ffmpeg $F $SRC -c:v libx265 -pix_fmt yuv420p -tag:v hvc1 -c:a ac3 -b:a 192k -shortest "$OUT/hevc_ac3.mp4"
ffmpeg $F $SRC -c:v libx265 -pix_fmt yuv420p -c:a ac3 -b:a 192k -shortest "$OUT/hevc_ac3.mkv"
ffmpeg $F $SRC -c:v libvpx-vp9 -b:v 300k -c:a libopus -shortest "$OUT/vp9_opus.webm"
ffmpeg $F -f lavfi -i testsrc2=size=640x360:rate=25 -f lavfi -i sine=frequency=440 -f lavfi -i sine=frequency=660 -t 20 \
  -map 0:v -map 1:a -map 2:a -metadata:s:a:0 language=eng -metadata:s:a:1 language=fra \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "$OUT/multi_audio.mkv"
echo "samples written to $OUT"
