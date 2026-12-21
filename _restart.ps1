# _restart.ps1 — dev-утилита перезапуска AICH.
# Раньше убивал ВСЕ node-процессы с "AICH" в командной строке
# и стартовал с хардкод-путями G:/Programs/NodeJS/node.exe + D:/AI/AICH.
# Теперь: фильтрует по точному пути скрипта (тот же index.js, что запускаем),
# использует `node` из PATH, пути вынесены в переменные от каталога скрипта.

$ErrorActionPreference = "Stop"

# Каталог репозитория = каталог этого скрипта (не хардкодим D:/AI/AICH).
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$EntryScript = Join-Path $RepoRoot "index.js"

# Точный путь entry-скрипта для фильтра (нормализуем слеши).
$EntryNorm = $EntryScript.Replace("\", "/")

# Убиваем ТОЛЬКО node-процессы, чей командной строке явно указан наш index.js.
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object {
    $cl = $_.CommandLine
    $cl -and ($cl.Replace("\", "/") -match [regex]::Escape($EntryNorm))
  } |
  ForEach-Object {
    Write-Host "Stopping PID $($_.ProcessId): $($_.CommandLine)"
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
  }

Start-Sleep -Milliseconds 800

# Запускаем через `node` из PATH (не хардкодим абсолютный путь к node.exe).
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Error "node не найден в PATH. Установите Node.js или запустите вручную."
  exit 1
}

Write-Host "Starting: $($nodeCmd.Source) $EntryScript"
Start-Process -FilePath $nodeCmd.Source -ArgumentList $EntryScript -WorkingDirectory $RepoRoot