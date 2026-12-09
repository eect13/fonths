@echo off
setlocal
title Fonths - Product Website Preview
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [Fonths] Node.js is required to preview the website.
  pause
  exit /b 1
)

start "" /b powershell -NoProfile -WindowStyle Hidden -Command "$deadline = (Get-Date).AddSeconds(15); while ((Get-Date) -lt $deadline) { try { $c = [Net.Sockets.TcpClient]::new(); $c.Connect('127.0.0.1', 4173); $c.Dispose(); Start-Process 'http://127.0.0.1:4173'; break } catch { Start-Sleep -Milliseconds 300 } }"
node scripts/preview-website.mjs
if errorlevel 1 (
  echo.
  echo [Fonths] Website preview exited with an error.
  pause
  exit /b 1
)
