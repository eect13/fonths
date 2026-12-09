@echo off
setlocal
title Fonths - Web Preview (Fast)
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [Fonths] Node.js is required to run web preview.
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

start "" /b powershell -NoProfile -WindowStyle Hidden -Command "$deadline = (Get-Date).AddSeconds(30); while ((Get-Date) -lt $deadline) { try { $c = [Net.Sockets.TcpClient]::new(); $c.Connect('127.0.0.1', 8080); $c.Dispose(); Start-Process 'http://127.0.0.1:8080'; break } catch { Start-Sleep -Milliseconds 500 } }"
call npm.cmd run dev
if errorlevel 1 (
  echo.
  echo [Fonths] Web preview exited with an error.
  pause
  exit /b 1
)
