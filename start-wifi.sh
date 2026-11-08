#!/usr/bin/env bash
# Starts Pneuma for other devices on the same Wi-Fi (iPad). The terminal shows the address and PIN.
cd "$(dirname "$0")"
python3 server.py --wifi
