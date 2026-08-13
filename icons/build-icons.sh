#!/usr/bin/env bash
# Regenerate the PNG icon set from icon.svg.
#
# ImageMagick's built-in SVG renderer does not support gradients (it fills them black),
# so the gradient plate and the rounded-corner mask are built with IM primitives and the
# SVG contributes only the flat-filled foreground. icon.svg stays the visual source of
# truth — real renderers (browsers, Figma, the store listing) draw it correctly as-is.
#
# Usage: ./build-icons.sh
set -euo pipefail
cd "$(dirname "$0")"

R=512                       # supersample, then downscale to each target
RX=$((R * 28 / 128))        # corner radius, proportional to icon.svg's rx="28"

# 1. Diagonal gradient plate, clipped to a rounded square.
#    `gradient:` only runs top-to-bottom and rotating it leaves white corners behind,
#    so the diagonal is interpolated directly between the two opposite corners instead.
magick -size ${R}x${R} xc: \
  -sparse-color barycentric "0,0 #8a72ff $((R - 1)),$((R - 1)) #5a3ff0" \
  \( -size ${R}x${R} xc:none -fill white \
     -draw "roundrectangle 0,0,$((R - 1)),$((R - 1)),${RX},${RX}" \) \
  -alpha set -compose DstIn -composite PNG32:_plate.png

# 2. Foreground (bubble + bars) from the SVG, background rect stripped.
sed '/<rect width="128" height="128"/d' icon.svg \
  | magick -background none -density 1200 svg:- -resize ${R}x${R} PNG32:_fg.png

magick _plate.png _fg.png -compose Over -composite PNG32:_icon.png

for s in 16 32 48 128; do
  magick _icon.png -filter Lanczos -resize ${s}x${s} PNG32:"icon${s}.png"
done

rm -f _plate.png _fg.png _icon.png
echo "✓ icon16/32/48/128.png regenerated from icon.svg"
