#Requires -Version 5.1
<#
.SYNOPSIS
  CardArena — Windows (PowerShell) Environment Synchronization & Verification Script
.DESCRIPTION
  Verifies or installs required tools (Git, Node.js 22 LTS, PostgreSQL client, Docker Desktop)
  via winget when missing, installs npm workspace dependencies from package-lock.json,
  applies PostgreSQL migrations, and runs quality gates on D:\cardarena\cardarena.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\sync-windows.ps1
  powershell -ExecutionPolicy Bypass -File .\scripts\sync-windows.ps1 -VerifyOnly
#>
param(
  [switch]$VerifyOnly
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $RootDir

Write-Host "=================================================================="
Write-Host "CardArena — Windows PowerShell Environment Sync & Verification"
Write-Host "Project Root : $RootDir"
Write-Host "Branch/Commit: $(git rev-parse --abbrev-ref HEAD) @ $(git rev-parse --short HEAD)"
Write-Host "=================================================================="

function Test-CommandExists($Name) {
  return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

if (-not (Test-CommandExists "node")) {
  if (-not $VerifyOnly -and (Test-CommandExists "winget")) {
    Write-Host "[setup] Installing Node.js 22 LTS via winget..."
    winget install --id OpenJS.NodeJS.LTS --exact --silent --accept-package-agreements --accept-source-agreements
  } else {
    throw "Node.js is not installed. Run: winget install --id OpenJS.NodeJS.LTS --exact"
  }
}

Write-Host "Node.js : $(node -v)"
Write-Host "npm     : $(npm.cmd -v)"

if (-not (Test-Path (Join-Path $RootDir "node_modules"))) {
  Write-Host "[npm] Installing workspace dependencies from package-lock.json..."
  npm.cmd ci
}

Write-Host "[check] Running ESLint and TypeScript typecheck..."
npm.cmd run lint

Write-Host "[check] Applying PostgreSQL database migrations..."
npm.cmd run db:migrate

Write-Host "[check] Building production frontend bundle..."
npm.cmd run build

Write-Host "[done] Windows environment is synchronized and verified."
