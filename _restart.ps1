Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like "*AICH*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Start-Sleep 1
Start-Process -FilePath "G:/Programs/NodeJS/node.exe" -ArgumentList "D:/AI/AICH/index.js" -WorkingDirectory "D:/AI/AICH"