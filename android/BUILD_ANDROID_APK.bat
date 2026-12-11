@echo off
setlocal
set "ROOT=%~dp0"
cd /d "%ROOT%"

set "JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-17.0.18.8-hotspot"
set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"

for /f "delims=" %%G in ('powershell -NoProfile -Command "(Get-ChildItem \"$env:USERPROFILE\.gradle\wrapper\dists\gradle-8.13*\" -Recurse -Filter gradle.bat | Select-Object -First 1).FullName"') do set "GRADLE_BAT=%%G"

if "%GRADLE_BAT%"=="" (
  echo Fehler: Gradle 8.13 nicht gefunden.
  exit /b 1
)

echo [1/2] Baue TATARUS Navigator Android APK...
call "%GRADLE_BAT%" :app:assembleDebug --no-daemon
if errorlevel 1 exit /b 1

copy /Y "app\build\outputs\apk\debug\app-debug.apk" "TATARUS-Navigator.apk" >nul
echo [2/2] Fertig! APK erstellt: %ROOT%TATARUS-Navigator.apk
exit /b 0
