@echo off
title ระบบเพิ่มค่าบริการ fee_schedule อัตโนมัติ
cd /d "%~dp0"
if not exist node_modules (
  echo กำลังติดตั้งไลบรารีครั้งแรก...
  call npm install
)
node server.js
pause
