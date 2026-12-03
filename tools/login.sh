#!/usr/bin/env bash
# Sign in to the YouTube test account once, in the same Chromium that
# tools/preview.sh uses. The browser runs on the server; you drive it from any
# browser on the LAN through noVNC. The profile it saves (outside the repo)
# keeps preview.sh signed in, and every preview run refreshes its cookies.
#   tools/login.sh          start; prints the link to open
#   tools/login.sh stop     close Chromium cleanly (saves the sign-in)
# Use the test account only, never a personal one.
set -euo pipefail
cd "$(dirname "$0")/.."
PW_VERSION=1.65.3
IMAGE="ownfeed-login:$PW_VERSION"
NAME=ownfeed-login
PROFILE="${OWNFEED_PROFILE:-$HOME/.local/share/ownfeed/youtube-profile}"
BIND="${OWNFEED_LOGIN_BIND:-$(hostname -I | awk '{print $1}')}"
PORT="${OWNFEED_LOGIN_PORT:-6080}"

if [ "${1:-}" = stop ]; then
  docker exec "$NAME" pkill -TERM -f '/chrome-linux64/chrome' 2>/dev/null || true
  timeout 20 docker wait "$NAME" >/dev/null 2>&1 || docker stop "$NAME" >/dev/null
  echo "Stopped. Profile: $PROFILE"
  exit 0
fi

if docker ps -q --filter name=^$NAME$ | grep -q .; then echo "Already running: tools/login.sh stop" >&2; exit 1; fi
docker image inspect "$IMAGE" >/dev/null 2>&1 ||
  docker build -q -t "$IMAGE" --build-arg PW_VERSION="$PW_VERSION" -f tools/login.Dockerfile tools >/dev/null
mkdir -p "$PROFILE" && chmod 700 "$PROFILE"
# Each container has its own hostname, so Chromium reads the last one's lock as
# "in use on another computer". Only one container uses the profile at a time.
rm -f "$PROFILE"/Singleton{Lock,Cookie,Socket}
PASS="$(openssl rand -hex 6)"

# Flags match what Playwright passes, so the profile opens the same way in
# both (notably the "basic" password store, which encrypts the cookies).
docker run -d --rm --name "$NAME" --init --ipc=host \
  -u "$(id -u):$(id -g)" -e HOME=/tmp -e PASS="$PASS" \
  -v "$PROFILE:/profile" -p "$BIND:$PORT:6080" \
  "$IMAGE" sh -c '
    Xvfb :99 -screen 0 1280x900x24 -nolisten tcp & export DISPLAY=:99
    x11vnc -storepasswd "$PASS" /tmp/vncpass >/dev/null 2>&1
    x11vnc -display :99 -rfbauth /tmp/vncpass -localhost -forever -shared -quiet -rfbport 5900 >/dev/null 2>&1 &
    websockify --web /usr/share/novnc 6080 localhost:5900 >/dev/null 2>&1 &
    sleep 1
    exec /ms-playwright/chromium-*/chrome-linux64/chrome \
      --user-data-dir=/profile --password-store=basic --use-mock-keychain \
      --no-sandbox --test-type --no-first-run --no-default-browser-check \
      --window-position=0,0 --window-size=1280,900 --lang=en-GB \
      https://accounts.google.com/ServiceLogin?continue=https://www.youtube.com/' >/dev/null

echo "Open: http://$BIND:$PORT/vnc.html?autoconnect=1&resize=scale&password=$PASS"
echo "When signed in: tools/login.sh stop"
