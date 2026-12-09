@echo off
setlocal
title Fonths - Desktop Preview (Live)
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [Fonths] Node.js is required to run local preview.
  pause
  exit /b 1
)

where cargo >nul 2>nul
if errorlevel 1 (
  echo [Fonths] Rust / Cargo is required for live desktop preview.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [Fonths] Installing dependencies...
  call npm.cmd install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

powershell -NoProfile -Command "try { $c = [Net.Sockets.TcpClient]::new(); $c.Connect('127.0.0.1', 8080); $c.Dispose(); exit 0 } catch { exit 1 }"
if not errorlevel 1 (
  echo [Fonths] Note: Port 8080 is already listening. If Vite fails to bind, close the other preview window first.
)

call npm.cmd run preview:desktop
if errorlevel 1 (
  echo.
  echo [Fonths] Desktop preview exited with an error.
  pause
  exit /b 1
)
