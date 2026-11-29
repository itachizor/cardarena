#!/usr/bin/env bash
# CardArena — WSL / Linux Environment Synchronization & Verification Script
# Usage:
#   bash scripts/sync-wsl.sh           # Full setup + migrations + verification
#   bash scripts/sync-wsl.sh --verify  # Verification only (no apt installs)

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

VERIFY_ONLY=0
if [[ "${1:-}" == "--verify" ]]; then
  VERIFY_ONLY=1
fi

echo "=================================================================="
echo "CardArena — WSL / Linux Environment Sync & Verification"
echo "Project Root : $ROOT_DIR"
echo "Branch/Commit: $(git rev-parse --abbrev-ref HEAD) @ $(git rev-parse --short HEAD)"
echo "Node / npm   : $(node -v 2>/dev/null || echo 'missing') / $(npm -v 2>/dev/null || echo 'missing')"
echo "=================================================================="

if [[ "$ROOT_DIR" == /mnt/* ]]; then
  echo "[info] Detected WSL DrvFs mount ($ROOT_DIR). Vite polling will be enabled automatically."
  export VITE_USE_POLLING=true
fi

if [[ "$VERIFY_ONLY" -eq 0 ]]; then
  if ! command -v psql >/dev/null 2>&1 || ! command -v sqlite3 >/dev/null 2>&1; then
    if command -v apt-get >/dev/null 2>&1; then
      echo "[setup] Installing PostgreSQL 17 and SQLite3 via apt-get..."
      sudo apt-get update -qq
      sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql postgresql-client postgresql-contrib sqlite3
    fi
  fi
fi

if command -v pg_isready >/dev/null 2>&1; then
  if ! pg_isready -h 127.0.0.1 -p "${POSTGRES_PORT:-5432}" >/dev/null 2>&1; then
    echo "[postgres] Starting local PostgreSQL cluster..."
    sudo pg_ctlcluster 17 main start 2>/dev/null || sudo service postgresql start || true
  fi
fi

if [[ ! -d node_modules ]]; then
  echo "[npm] Installing workspace dependencies via npm ci..."
  npm ci
fi

echo "[check] Running TypeScript typecheck & ESLint..."
npm run lint

echo "[check] Applying PostgreSQL migrations..."
npm run db:migrate

echo "[check] Building production frontend bundle..."
npm run build

echo "[done] WSL / Linux environment is synchronized and verified."
