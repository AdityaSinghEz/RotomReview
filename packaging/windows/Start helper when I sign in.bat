@echo off
rem Makes the PS Review helper start (minimised) each time you sign in to Windows.
rem To undo it, delete "PS Review helper.lnk" from your Startup folder (Win+R, then: shell:startup).
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup')+'\PS Review helper.lnk'); $s.TargetPath='%~dp0Start PS Review Helper.bat'; $s.WorkingDirectory='%~dp0'; $s.WindowStyle=7; $s.Save()"
if errorlevel 1 (echo Could not create the shortcut.) else (echo Done. The helper will start when you sign in.)
pause
