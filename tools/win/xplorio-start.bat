@echo off
title Xplorio
rem Startet Xplorio unter Windows (Test-Stand). Weitere Optionen an die Zeile anhaengen, z. B. -Exclusive
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0xplorio-start.ps1" %*
