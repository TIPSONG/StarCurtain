@echo off
setlocal
cd /d "%~dp0"
title StarCurtain
where node >nul 2>nul
if errorlevel 1 (
  echo StarCurtain requires Node.js 24 or later.
  pause
  exit /b 1
)
node server.mjs --open
if errorlevel 1 pause
