@echo off
rem EdgeDeck neu starten (Server im Hintergrund + Anzeige auf der XENEON EDGE). Fenster schliesst sich selbst.
start "" "%SystemRoot%\System32\conhost.exe" powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0neustart.ps1"
