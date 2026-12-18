@echo off
setlocal
node "%~dp0setup-secrets.mjs" %*
exit /b %ERRORLEVEL%
