@echo off
chcp 65001 >nul
title Chat RPG server
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Нужен Node.js LTS: https://nodejs.org ^(установи и запусти снова^)
  echo.
  pause
  exit /b 1
)

node server\server.js %*
if errorlevel 1 pause
