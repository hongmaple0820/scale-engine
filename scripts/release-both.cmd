@echo off
setlocal
node "%~dp0deploy-site.mjs" --target both %*
exit /b %ERRORLEVEL%
