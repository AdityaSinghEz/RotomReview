@echo off
rem Starts the RotomReview helper. Leave this window open while you review games; close it to stop the helper.
rem Reviews and downloaded Showdown versions are kept in %LOCALAPPDATA%\RotomReviewHelper.
title RotomReview helper
cd /d "%~dp0"
set "STORE=%LOCALAPPDATA%\RotomReviewHelper"
if not exist "%STORE%\data" mkdir "%STORE%\data"
if not exist "%STORE%\sims" mkdir "%STORE%\sims"
rem Search with half of the processor's logical cores (at least 1, at most 8), so the computer stays usable.
set /a THREADS=%NUMBER_OF_PROCESSORS%/2
if %THREADS% lss 1 set THREADS=1
if %THREADS% gtr 8 set THREADS=8
"runtime\node\node.exe" app\helper.mjs --python "runtime\python\python.exe" --model "data\model-rich.json" --data "%STORE%\data" --sim-root "%STORE%\sims" --threads %THREADS%
echo.
echo The helper stopped. Press any key to close this window.
pause >nul
