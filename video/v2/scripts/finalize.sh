#!/usr/bin/env bash
# Copy renders to v2/deliverables as broadcast-range yuv420p H.264 (plays the same everywhere).
# Run from video/:  bash v2/scripts/finalize.sh
set -e
FF=$(.media/venv/bin/python -c 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())')
mkdir -p v2/deliverables
for f in QR-Menu-film-16x9 QR-Menu-film-4x5 QR-Menu-cut30-4x5 QR-Menu-cut15-4x5; do
  [ -f output/$f.mp4 ] || continue
  "$FF" -hide_banner -loglevel error -y -i output/$f.mp4 -vf 'scale=in_range=pc:out_range=tv,format=yuv420p' \
    -c:v libx264 -preset veryfast -crf 20 -color_range tv -color_primaries bt709 -color_trc bt709 -colorspace bt709 \
    -c:a copy -movflags +faststart v2/deliverables/$f.mp4
  echo "$f ok"
done
