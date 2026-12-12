#!/usr/bin/env bash
# Navigation Atlas – Start unter Linux/macOS (Terminal).
cd "$(dirname "$0")" || exit 1
node --experimental-strip-types src/cli.ts serve &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
sleep 1
if command -v xdg-open >/dev/null 2>&1; then xdg-open "http://127.0.0.1:8787" >/dev/null 2>&1;
elif command -v open >/dev/null 2>&1; then open "http://127.0.0.1:8787"; fi
wait $SRV
