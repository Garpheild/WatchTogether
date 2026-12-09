<#
.SYNOPSIS
  Останавливает Postgres проекта (данные в volume сохраняются).
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  throw 'Docker не найден'
}

docker compose stop db
Write-Host 'Postgres остановлен. Данные остались в volume watchtogether_pgdata.' -ForegroundColor Green
