@echo off
title EdgeDeck - Discord einrichten
cd /d "%~dp0"
echo.
echo Vorher einmalig: https://discord.com/developers/applications
echo   1. "New Application" anlegen (Name z.B. EdgeDeck)
echo   2. OAuth2: Client ID kopieren, "Reset Secret" und Client Secret kopieren
echo   3. OAuth2 - Redirects: http://localhost hinzufuegen und speichern
echo.
node server/index.js --setup-discord
echo.
echo Fertig. Das Discord-Panel verbindet sich nach dem naechsten Neustart von start.cmd.
pause
