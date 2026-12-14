@echo off
title Push Updates to GitHub - Academic & Admin Calendar Portal
color 0B
echo =======================================================================
echo   J AND D INSTITUTE OF NURSING - PUSH CALENDAR PORTAL TO GITHUB
echo =======================================================================
echo.
cd /d %~dp0

where git >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Git is not installed on this PC!
    pause
    exit /b
)

echo [1/3] Staging all updates...
git add -A

echo.
set /p commit_msg="Enter update description (or press Enter): "
if "%commit_msg%"=="" set commit_msg=Update academic calendar portal

echo.
echo [2/3] Committing: %commit_msg%
git commit -m "%commit_msg%"

echo.
echo [3/3] Uploading to GitHub repository...
git push -u origin main
if errorlevel 1 (
    echo.
    echo Ensure your GitHub remote 'origin' is configured and created on GitHub.
)

echo.
echo =======================================================================
echo   Done! Vercel will auto-deploy once pushed to GitHub.
echo =======================================================================
echo.
pause
