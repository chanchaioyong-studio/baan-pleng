@echo off
chcp 65001 >nul
setlocal
title Yong Jam - บ้านเพลง
cd /d "%~dp0"

echo.
echo  ==============================================
echo    บ้านเพลง (Yong Jam)  -  กำลังเริ่มต้น...
echo  ==============================================
echo.

rem ---- 1) ตรวจ Node.js ----
where node >nul 2>nul
if errorlevel 1 goto nonode

for /f "tokens=1 delims=." %%a in ('node -v') do set NV=%%a
set NV=%NV:v=%
if %NV% LSS 18 goto oldnode

rem ---- 2) ติดตั้งไลบรารี (เฉพาะเมื่อโปรเจกต์ต้องใช้ และยังไม่เคยติดตั้ง) ----
if exist node_modules goto run
findstr /c:"\"dependencies\"" package.json >nul 2>nul
if errorlevel 1 goto run
echo กำลังติดตั้งไลบรารี (ครั้งแรกครั้งเดียว)...
call npm install --omit=dev
if errorlevel 1 goto npmfail

:run
echo เปิดเซิร์ฟเวอร์ และเปิด Edge ไปที่หน้าเจ้าของบ้านให้อัตโนมัติ
echo (อย่าปิดหน้าต่างสีดำนี้ระหว่างเปิดเพลง)
echo.
node server.js --open
echo.
echo เซิร์ฟเวอร์หยุดทำงานแล้ว
pause
exit /b 0

:nonode
echo  ไม่พบ Node.js ในเครื่องนี้
echo.
where winget >nul 2>nul
if errorlevel 1 goto manualnode
echo  ติดตั้ง Node.js อัตโนมัติด้วย winget ไหม? (ใช้เวลาประมาณ 1-2 นาที)
choice /c YN /m "ติดตั้งเลย (Y) หรือไม่ (N)"
if errorlevel 2 goto manualnode
winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
echo.
echo  ติดตั้งเสร็จแล้ว  กรุณา "ปิดหน้าต่างนี้" แล้วดับเบิลคลิก start.bat ใหม่อีกครั้ง
pause
exit /b 0

:manualnode
echo  ไปดาวน์โหลด Node.js ตัว LTS ที่ https://nodejs.org แล้วติดตั้ง (กด Next ไปเรื่อย ๆ)
echo  จากนั้นดับเบิลคลิก start.bat ใหม่อีกครั้ง
start "" https://nodejs.org/en/download
pause
exit /b 1

:oldnode
echo  Node.js เวอร์ชันเก่าเกินไป (ต้อง 18 ขึ้นไป) - ติดตั้งตัว LTS ใหม่จาก https://nodejs.org
start "" https://nodejs.org/en/download
pause
exit /b 1

:npmfail
echo  ติดตั้งไลบรารีไม่สำเร็จ - เช็กอินเทอร์เน็ตแล้วลองใหม่
pause
exit /b 1
