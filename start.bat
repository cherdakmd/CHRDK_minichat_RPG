@echo off
chcp 65001 >nul
title Chat RPG server
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   ============================================
  echo   Node.js не найден!
  echo   Установи LTS с https://nodejs.org
  echo   ^(страница откроется в браузере^)
  echo   ============================================
  start "" https://nodejs.org/
  pause
  exit /b 1
)

echo.
echo  ⚔ Chat RPG запускается...
echo  Пульт:   http://localhost:8090/panel
echo  Оверлей: http://localhost:8090/overlay
echo  Окно можно свернуть: игра работает, пока оно открыто. Ctrl+C — стоп.
echo.

if not exist "engine\game.js" (
  echo  ⚠ Папка распакована неполностью: нет engine\game.js.
  echo  Скачай zip релиза заново и распакуй ЦЕЛИКОМ в новую пустую папку.
  echo.
  pause
  exit /b 1
)

node server\server.js %*
if errorlevel 1 (
  echo.
  echo  Сервер закрылся с ошибкой — прочитай сообщение выше.
  echo  Частая причина: порт 8090 занят. Запусти с другим: start.bat --port 8091
  pause
)
