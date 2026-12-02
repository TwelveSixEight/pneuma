#!/usr/bin/env bash
# Starts Pneuma at http://localhost:8765 and opens it in Google Chrome
# (Chromium/Brave/Firefox can't do the free speech recognition).
cd "$(dirname "$0")"
URL=http://localhost:8765
open_browser() {
  sleep 1
  for b in google-chrome-stable google-chrome microsoft-edge; do
    if command -v "$b" >/dev/null; then "$b" "$URL" >/dev/null 2>&1 & return; fi
  done
  echo "Google Chrome not found — install it, or open $URL in Chrome/Edge yourself."
  xdg-open "$URL" 2>/dev/null || open -a "Google Chrome" "$URL" 2>/dev/null
}
open_browser &
python3 server.py
