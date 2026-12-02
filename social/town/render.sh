#!/usr/bin/env bash
# Build a shot in headless Blender and render it.
#   ./render.sh shots/test_01.py [--stills 30,90 --scale 50] [--samples 32] [--save]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
BLENDER="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
shot="$1"; shift
exec "$BLENDER" --background --factory-startup --python-exit-code 1 --python "$here/$shot" -- "$@"
