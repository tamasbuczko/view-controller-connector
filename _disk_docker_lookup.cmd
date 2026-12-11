@echo off
set PATH=C:\Program Files\Docker\Docker\resources\bin;%PATH%
set OUT=%TEMP%\vcc-docker-lookup.txt
echo ==== START > "%OUT%"
powershell -NoProfile -Command "Get-PSDrive C | Select-Object @{n='UsedGB';e={[math]::Round($_.Used/1GB,2)}},@{n='FreeGB';e={[math]::Round($_.Free/1GB,2)}},@{n='TotalGB';e={[math]::Round(($_.Used+$_.Free)/1GB,2)}} | Format-List" >> "%OUT%" 2>&1
echo ==== docker ps -a >> "%OUT%"
docker ps -a >> "%OUT%" 2>&1
echo ==== docker system df >> "%OUT%"
docker system df >> "%OUT%" 2>&1
echo ==== docker system df -v >> "%OUT%"
docker system df -v >> "%OUT%" 2>&1
echo ==== docker images >> "%OUT%"
docker images >> "%OUT%" 2>&1
echo ==== docker volume ls >> "%OUT%"
docker volume ls >> "%OUT%" 2>&1
echo ==== VHDX >> "%OUT%"
dir /s "%LOCALAPPDATA%\Docker\wsl\*.vhdx" >> "%OUT%" 2>&1
echo ==== DONE >> "%OUT%"
type "%OUT%"
