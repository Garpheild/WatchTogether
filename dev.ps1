<#
.SYNOPSIS
  Поднимает всё окружение WatchTogether одной командой.

.DESCRIPTION
  1. Проверяет Docker и yarn.
  2. Создаёт backend/.env и frontend/.env из примеров, если их нет.
  3. Поднимает Postgres в Docker и ждёт healthcheck.
  4. Ставит зависимости, если нет node_modules.
  5. Применяет миграции.
  6. Запускает backend (:8000) и frontend (:5173) в одном окне.

.PARAMETER DbPort
  Порт, на который публикуется Postgres из контейнера. По умолчанию 5433,
  потому что 5432 обычно занят локальной установкой PostgreSQL.

.EXAMPLE
  .\dev.ps1
  .\dev.ps1 -DbPort 5432
#>
[CmdletBinding()]
param(
  [int]$DbPort = 5433
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
Set-Location $root

function Write-Step([string]$text) {
  Write-Host ''
  Write-Host "==> $text" -ForegroundColor Cyan
}

foreach ($tool in 'docker', 'yarn') {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
    throw "Не найден '$tool'. Установи его и повтори."
  }
}

if (-not (Get-Command corepack -ErrorAction SilentlyContinue)) {
  throw 'Не найден corepack. Установи Node.js 22+ и выполни: corepack enable'
}

$env:POSTGRES_PORT = "$DbPort"

Write-Step 'Готовлю .env'
$envFiles = @{
  "$root\backend\.env"  = @{
    Source   = "$root\backend\.env.example"
    DbPort   = $DbPort
  }
  "$root\frontend\.env" = @{
    Source = "$root\frontend\.env.example"
  }
}
foreach ($target in $envFiles.Keys) {
  if (Test-Path $target) {
    Write-Host "  $target уже есть, не трогаю"
    continue
  }
  $cfg = $envFiles[$target]
  Copy-Item $cfg.Source $target
  if ($cfg.DbPort) {
    (Get-Content $target) -replace 'localhost:5432', "localhost:$($cfg.DbPort)" |
      Set-Content $target -Encoding utf8
  }
  Write-Host "  создан $target"
}

Write-Step "Поднимаю Postgres на порту $DbPort"
docker compose up -d db | Out-Null
$healthy = $false
for ($i = 0; $i -lt 30; $i++) {
  $status = docker inspect --format '{{.State.Health.Status}}' watchtogether-db 2>$null
  if ($status -eq 'healthy') { $healthy = $true; break }
  Start-Sleep -Seconds 2
}
if (-not $healthy) {
  throw 'Postgres не стал healthy за 60 секунд. Посмотри: docker compose logs db'
}
Write-Host '  Postgres готов'

Write-Step 'Ставлю зависимости'
foreach ($dir in "$root\backend", "$root\frontend") {
  if (Test-Path "$dir\node_modules") {
    Write-Host "  $dir — уже установлены"
    continue
  }
  Write-Host "  $dir — yarn install"
  yarn --cwd $dir install
  if ($LASTEXITCODE -ne 0) { throw "yarn install упал в $dir" }
}

Write-Step 'Применяю миграции'
yarn --cwd "$root\backend" migrate
if ($LASTEXITCODE -ne 0) { throw 'Миграции не применились' }

Write-Step 'Запускаю серверы (Ctrl+C остановит оба)'
Write-Host '  backend  -> http://localhost:8000/api/v1/health'
Write-Host '  frontend -> http://localhost:5173'
npx --yes concurrently --kill-others --names 'api,web' --prefix-colors 'blue,green' `
  "yarn --cwd $root\backend dev" `
  "yarn --cwd $root\frontend dev"
