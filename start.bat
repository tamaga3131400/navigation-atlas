@echo off
rem Navigation Atlas - Start unter Windows (Doppelklick).
cd /d "%~dp0"
start /b node --experimental-strip-types src/cli.ts serve
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:8787
echo UI: http://127.0.0.1:8787  -  Fenster schliessen beendet den Server.
pause
