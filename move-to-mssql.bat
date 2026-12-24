@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0iis-connect.ps1" -ChooseStore -Store mssql & exit /b
