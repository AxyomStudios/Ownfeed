#!/usr/bin/env bash
# Run tools/preview.py in Microsoft's Playwright image (Chromium included),
# with this repo's extension/ loaded. Output: preview-out/ (gitignored).
#   tools/preview.sh ["search query"]
set -euo pipefail
cd "$(dirname "$0")/.."
PW_VERSION=1.65.3
# The image has the browsers only; the matching pip package is installed per run.
IMAGE="mcr.microsoft.com/playwright/python:v$PW_VERSION-noble"
rm -rf preview-out && mkdir -p preview-out
docker run --rm --init --ipc=host \
  -u "$(id -u):$(id -g)" -e HOME=/tmp -e PW_VERSION="$PW_VERSION" \
  -v "$PWD/extension:/ext:ro" \
  -v "$PWD/tools/preview.py:/preview.py:ro" \
  -v "$PWD/preview-out:/out" \
  "$IMAGE" sh -c 'pip install --quiet --user --break-system-packages --disable-pip-version-check "playwright==$PW_VERSION" && exec python3 /preview.py "$@"' sh "$@"
