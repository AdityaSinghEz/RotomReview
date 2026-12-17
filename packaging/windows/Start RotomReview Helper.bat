@echo off
rem Starts the RotomReview helper. Leave this window open while you review games; close it to stop the helper.
rem Reviews and downloaded Showdown versions are kept in %LOCALAPPDATA%\RotomReviewHelper.
title RotomReview helper
cd /d "%~dp0"
set "STORE=%LOCALAPPDATA%\RotomReviewHelper"
if not exist "%STORE%\data" mkdir "%STORE%\data"
if not exist "%STORE%\sims" mkdir "%STORE%\sims"
"runtime\node\node.exe" app\helper.mjs --python "runtime\python\python.exe" --model "data\model-rich.json" --data "%STORE%\data" --sim-root "%STORE%\sims"
echo.
echo The helper stopped. Press any key to close this window.
pause >nul
