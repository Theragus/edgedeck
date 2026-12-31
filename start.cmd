@echo off
title EdgeDeck Server
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js fehlt. Bitte Node.js 22 LTS oder neuer installieren: https://nodejs.org & pause & exit /b 1)
if not exist node_modules\ws (
  echo Installiere Abhaengigkeiten ...
  call npm install --omit=dev --no-audit --no-fund
)
rem --watch-path: Server- und Modulcode werden bei Aenderungen automatisch neu geladen.
node --watch-path=server --watch-path=modules server/index.js %*
pause
