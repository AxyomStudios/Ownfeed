# Playwright's image plus a VNC server and noVNC, so a person can sign in to
# the test Google account from a browser on the LAN. Used by tools/login.sh.
ARG PW_VERSION
FROM mcr.microsoft.com/playwright/python:v${PW_VERSION}-noble
USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends x11vnc novnc websockify \
 && rm -rf /var/lib/apt/lists/*
