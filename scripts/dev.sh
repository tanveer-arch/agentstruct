#!/usr/bin/env bash
# One-command dev setup for Agenstruct: creates/activates venv, installs
# dependencies, starts the Python core and the Next.js Studio, and reports
# named failure steps clearly.
#
# Usage:  scripts/dev.sh   (from the repository root)
set -u

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR" || { echo "[step: cd-root] failed to enter $ROOT_DIR"; exit 1; }

step() { echo; echo "==> $*"; }

fail() { echo "[step:$1] FAILED: $2" >&2; exit 1; }

# 1. Prerequisites
step "checking prerequisites"
command -v python3 >/dev/null 2>&1 || fail "prereq" "python3 not found (need Python 3.10+)"
command -v node >/dev/null 2>&1 || fail "prereq" "node not found (need Node.js 20+)"
command -v npm >/dev/null 2>&1 || fail "prereq" "npm not found"

# 2. Python core venv + install
step "creating python venv (harnesslab)"
cd "$ROOT_DIR/harnesslab" || fail "cd-harnesslab" "harnesslab/ directory missing"
if [ ! -d .venv ]; then
  python3 -m venv .venv || fail "venv" "python3 -m venv .venv failed"
fi
.venv/bin/pip install -e ".[dev]" fastapi uvicorn httpx || fail "pip-install" "pip install failed"

# 3. Start core in background
step "starting python core (harnesslab serve)"
.venv/bin/harnesslab serve >/tmp/agenstruct-core.log 2>&1 &
CORE_PID=$!
sleep 2
if ! kill -0 "$CORE_PID" 2>/dev/null; then
  fail "core-start" "harnesslab serve exited early; see /tmp/agenstruct-core.log"
fi

# 4. Studio deps + dev server
step "installing studio dependencies"
cd "$ROOT_DIR/agenstruct/apps/studio" || fail "cd-studio" "agenstruct/apps/studio/ directory missing"
npm install || fail "npm-install" "npm install failed"

step "starting studio dev server"
npm run dev
STUDIO_STATUS=$?

# 5. Cleanup core on exit
kill "$CORE_PID" 2>/dev/null
wait "$CORE_PID" 2>/dev/null
exit $STUDIO_STATUS
