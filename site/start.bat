@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [오류] Node.js가 설치되어 있지 않아요. https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행하세요.
  pause
  exit /b
)
if "%ADMIN_KEY%"=="" set /p ADMIN_KEY=관리자 비밀번호를 정해 주세요 (엔터만 누르면 관리자 화면 꺼짐): 
start "" http://localhost:3000
echo 가격 설정: http://localhost:3000/admin
node server.js
pause
