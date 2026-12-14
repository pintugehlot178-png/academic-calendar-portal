@echo off
title J & D Institute of Nursing - Academic & Admin Calendar Portal
color 0A
cd /d %~dp0

if not exist node_modules (
    echo Installing dependencies for first-time setup...
    call npm.cmd install
)

echo Starting portal on http://localhost:5050 ...
start "" http://localhost:5050
node server.js
pause
