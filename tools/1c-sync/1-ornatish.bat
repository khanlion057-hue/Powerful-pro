@echo off
chcp 65001 >nul
cd /d "%~dp0"
python --version || (echo Python topilmadi. python.org dan o'rnating, "Add Python to PATH" belgisini qo'ying. & pause & exit /b 1)
python -m pip install -r requirements.txt
echo.
echo Tayyor. Endi 2-tekshirish.bat ni oching.
pause
