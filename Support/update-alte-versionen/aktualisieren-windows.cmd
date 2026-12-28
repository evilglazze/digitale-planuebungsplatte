@echo off
rem Ordner der alten Version auf diese Datei ziehen oder doppelklicken
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js wurde nicht gefunden. Bitte Node.js 20 oder neuer installieren.
  pause
  exit /b 1
)
node "%~dp0aktualisieren.js" %*
echo.
pause
