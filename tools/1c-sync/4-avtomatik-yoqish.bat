@echo off
chcp 65001 >nul
cd /d "%~dp0"
schtasks /Create /SC MINUTE /MO 15 /TN "POWERFUL 1C sinx" /TR "\"%~dp0sinx-fon.bat\"" /F
schtasks /Create /SC MINUTE /MO 2 /TN "POWERFUL 1C tahrirlar" /TR "\"%~dp0tahrir-fon.bat\"" /F
echo.
echo Yoqildi: to'liq sinxronizatsiya har 15 daqiqada, POWERFUL'dagi tahrirlar 1C ga har 2 daqiqada.
echo O'chirish: schtasks /Delete /TN "POWERFUL 1C sinx" /F  va  schtasks /Delete /TN "POWERFUL 1C tahrirlar" /F
pause
