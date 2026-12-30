@echo off
title BitChord TV sign-in
powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0sign-in.ps1"
echo.
pause
