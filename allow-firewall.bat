@echo off
chcp 65001 >nul
setlocal
title Yong Jam - อนุญาต Firewall
cd /d "%~dp0"

rem ต้องรันแบบผู้ดูแลระบบ (Administrator) - ถ้ายังไม่ใช่ ให้ขอสิทธิ์ใหม่อัตโนมัติ
net session >nul 2>&1
if errorlevel 1 (
  echo กำลังขอสิทธิ์ผู้ดูแลระบบ... กด "ใช่" ในหน้าต่างที่เด้งขึ้นมา
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo เปิดพอร์ต 3000-3010 ให้อุปกรณ์ในวง Wi-Fi บ้าน (Private) เข้าถึงบ้านเพลงได้...
netsh advfirewall firewall delete rule name="YongJam" >nul 2>&1
netsh advfirewall firewall add rule name="YongJam" dir=in action=allow protocol=TCP localport=3000-3010 profile=private,domain
if errorlevel 1 (
  echo ทำไม่สำเร็จ - ลองคลิกขวาที่ไฟล์นี้ แล้วเลือก Run as administrator
) else (
  echo.
  echo เรียบร้อย! ตอนนี้มือถือที่ต่อ Wi-Fi เดียวกันจะสแกน QR เข้ามาได้แล้ว
  echo ถ้ายังเข้าไม่ได้ ดูหัวข้อ "แก้ปัญหา" ใน README.md
)
echo.
pause
