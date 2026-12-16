#!/usr/bin/env bash
# Idempotent project setup: node >= 20 check, then install npm deps (skipped when already current).
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then echo "node not found (need >= 20)" >&2; exit 1; fi
major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$major" -lt 20 ]; then echo "node >= 20 required, found $(node -v)" >&2; exit 1; fi
if [ -f package-lock.json ]; then
  want=$(sha256sum package-lock.json | cut -d' ' -f1)
  if [ -d node_modules/@resvg/resvg-js ] && [ "$(cat node_modules/.lock-stamp 2>/dev/null || true)" = "$want" ]; then
    echo "npm deps already installed for this lockfile; skipping"
  else
    npm ci
    echo "$want" > node_modules/.lock-stamp
  fi
else
  npm install
fi
# Claude Code plugins used by the workflow (user scope; skipped when present)
if command -v claude >/dev/null 2>&1; then
  if claude plugin list 2>/dev/null | grep -q 'frontend-design@claude-plugins-official'; then
    echo "frontend-design plugin already installed; skipping"
  else
    claude plugin install frontend-design@claude-plugins-official || echo "frontend-design plugin install failed (non-fatal)" >&2
  fi
fi
