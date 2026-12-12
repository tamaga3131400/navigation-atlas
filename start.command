#!/bin/bash
# Navigation Atlas – macOS Doppelklick-Start (lokale App).
cd "$(dirname "$0")" || exit 1
echo "🗺️  Navigation Atlas startet …"
node --experimental-strip-types src/cli.ts serve &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
sleep 1
open "http://127.0.0.1:8787" 2>/dev/null
echo "   UI: http://127.0.0.1:8787  –  Fenster schließen oder Ctrl+C beendet den Server."
wait $SRV
