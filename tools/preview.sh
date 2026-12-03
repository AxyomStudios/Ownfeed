#!/usr/bin/env bash
# Run tools/preview.py in Microsoft's Playwright image (Chromium included),
# with this repo's extension/ loaded. Output: preview-out/ (gitignored).
# Signed in as the test account when tools/login.sh has saved its profile;
# OWNFEED_SIGNED_OUT=1 runs signed out anyway.
#   tools/preview.sh ["search query"]
set -euo pipefail
cd "$(dirname "$0")/.."
PW_VERSION=1.65.3
# The image has the browsers only; the matching pip package is installed per run.
IMAGE="mcr.microsoft.com/playwright/python:v$PW_VERSION-noble"
PROFILE="${OWNFEED_PROFILE:-$HOME/.local/share/ownfeed/youtube-profile}"
PROFILE_MOUNT=()
if [ -z "${OWNFEED_SIGNED_OUT:-}" ] && [ -d "$PROFILE/Default" ]; then
  if docker ps -q --filter name=^ownfeed-login$ | grep -q .; then
    echo "The sign-in browser is still using the profile: run tools/login.sh stop first." >&2
    exit 1
  fi
  PROFILE_MOUNT=(-v "$PROFILE:/profile")
  # Each container has its own hostname, so Chromium reads the last one's lock as
  # "in use on another computer". Only one container uses the profile at a time.
  rm -f "$PROFILE"/Singleton{Lock,Cookie,Socket}
fi
rm -rf preview-out && mkdir -p preview-out
docker run --rm --init --ipc=host \
  -u "$(id -u):$(id -g)" -e HOME=/tmp -e PW_VERSION="$PW_VERSION" -e OWNFEED_SETTINGS="${OWNFEED_SETTINGS:-}" \
  -v "$PWD/extension:/ext:ro" \
  -v "$PWD/tools/preview.py:/preview.py:ro" \
  -v "$PWD/preview-out:/out" "${PROFILE_MOUNT[@]}" \
  "$IMAGE" sh -c 'pip install --quiet --user --break-system-packages --disable-pip-version-check "playwright==$PW_VERSION" && exec python3 /preview.py "$@"' sh "$@"
