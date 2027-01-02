#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CORE_DIR="${ROOT_DIR}/harnesslab"
STUDIO_DIR="${ROOT_DIR}/agenstruct/apps/studio"
VENV_DIR="${CORE_DIR}/.venv"
VENV_PYTHON="${VENV_DIR}/bin/python"
VENV_HARNESSLAB="${VENV_DIR}/bin/harnesslab"
CORE_URL="${NEXT_PUBLIC_AGENSTRUCT_CORE_URL:-http://127.0.0.1:8000}"
CORE_HOST="127.0.0.1"
CORE_PORT="8000"
CORE_PID=""
CURRENT_STEP="init"

log_step() {
  CURRENT_STEP="$1"
  printf '\n==> [%s] %s\n' "$CURRENT_STEP" "$2"
}

fail_step() {
  local step="$1"
  local message="$2"
  printf '\nERROR [step: %s]: %s\n' "$step" "$message" >&2
  exit 1
}

cleanup() {
  local exit_code=$?
  if [[ -n "${CORE_PID}" ]] && kill -0 "${CORE_PID}" 2>/dev/null; then
    printf '\n==> [cleanup] Stopping Python core (PID %s)...\n' "${CORE_PID}"
    kill "${CORE_PID}" 2>/dev/null || true
    wait "${CORE_PID}" 2>/dev/null || true
  fi
  if [[ "${exit_code}" -ne 0 && "${CURRENT_STEP}" != "done" ]]; then
    printf '\nSetup failed during step "%s" (exit code %s).\n' "${CURRENT_STEP}" "${exit_code}" >&2
  fi
}

trap cleanup EXIT INT TERM

# 1. Check prerequisites
log_step "prerequisites" "Checking Python, Node.js, npm, and repository layout..."

[[ -d "${CORE_DIR}" ]] || fail_step "prerequisites" "Missing directory: ${CORE_DIR}"
[[ -d "${STUDIO_DIR}" ]] || fail_step "prerequisites" "Missing directory: ${STUDIO_DIR}"

if command -v python3 >/dev/null 2>&1; then
  PYTHON_BIN="python3"
elif command -v python >/dev/null 2>&1; then
  PYTHON_BIN="python"
else
  fail_step "prerequisites" "Python 3.10+ is required, but neither 'python3' nor 'python' was found in PATH."
fi

"${PYTHON_BIN}" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)' \
  || fail_step "prerequisites" "Python 3.10+ is required (found $("${PYTHON_BIN}" --version 2>&1))."

command -v node >/dev/null 2>&1 \
  || fail_step "prerequisites" "Node.js 20+ is required, but 'node' was not found in PATH."

node -e 'const major = Number(process.versions.node.split(".")[0]); process.exit(major >= 20 ? 0 : 1);' \
  || fail_step "prerequisites" "Node.js 20+ is required (found $(node --version 2>&1))."

command -v npm >/dev/null 2>&1 \
  || fail_step "prerequisites" "npm is required, but 'npm' was not found in PATH."

printf 'Using %s, Node.js %s, npm %s\n' "$("${PYTHON_BIN}" --version 2>&1)" "$(node --version)" "$(npm --version)"

# 2. Create Python virtual environment
log_step "venv" "Ensuring Python virtual environment exists at harnesslab/.venv..."

if [[ ! -x "${VENV_PYTHON}" ]]; then
  "${PYTHON_BIN}" -m venv "${VENV_DIR}" \
    || fail_step "venv" "Failed to create virtual environment at ${VENV_DIR}."
else
  printf 'Existing virtual environment found at %s\n' "${VENV_DIR}"
fi

# 3. Install Python core dependencies
log_step "python-install" "Installing Python core dependencies in harnesslab/.venv..."

(
  cd "${CORE_DIR}"
  "${VENV_PYTHON}" -m pip install -e ".[dev]" fastapi uvicorn httpx
) || fail_step "python-install" "Failed to install Python dependencies in ${CORE_DIR}."

[[ -x "${VENV_HARNESSLAB}" ]] \
  || fail_step "python-install" "Expected CLI executable not found after install: ${VENV_HARNESSLAB}"

# 4. Install Studio dependencies
log_step "studio-install" "Installing Studio npm dependencies..."

(
  cd "${STUDIO_DIR}"
  npm install
) || fail_step "studio-install" "Failed to run 'npm install' in ${STUDIO_DIR}."

# 5. Parse core host/port and start Python core
log_step "core-start" "Starting Python core at ${CORE_URL}..."

PARSED_HOST_PORT="$("${VENV_PYTHON}" -c '
import sys
from urllib.parse import urlparse
u = urlparse(sys.argv[1])
host = u.hostname or "127.0.0.1"
port = u.port or (443 if u.scheme == "https" else 80)
print(f"{host} {port}")
' "${CORE_URL}")" || fail_step "core-start" "Invalid NEXT_PUBLIC_AGENSTRUCT_CORE_URL: ${CORE_URL}"
read -r CORE_HOST CORE_PORT <<< "${PARSED_HOST_PORT}"

(
  cd "${CORE_DIR}"
  exec "${VENV_HARNESSLAB}" serve --host "${CORE_HOST}" --port "${CORE_PORT}"
) &
CORE_PID=$!

# Wait for core health check
READY=0
for _ in $(seq 1 60); do
  if ! kill -0 "${CORE_PID}" 2>/dev/null; then
    fail_step "core-start" "Python core exited unexpectedly before passing health check at ${CORE_URL}/api/health."
  fi
  if "${VENV_PYTHON}" -c '
import sys, urllib.request
try:
    with urllib.request.urlopen(sys.argv[1], timeout=1) as resp:
        raise SystemExit(0 if resp.status == 200 else 1)
except Exception:
    raise SystemExit(1)
' "${CORE_URL}/api/health"; then
    READY=1
    break
  fi
  sleep 0.5
done

if [[ "${READY}" -ne 1 ]]; then
  fail_step "core-start" "Timed out waiting for Python core health check at ${CORE_URL}/api/health."
fi

printf 'Python core is ready at %s\n' "${CORE_URL}"

# 6. Start Studio
log_step "studio-start" "Starting Agenstruct Studio at http://localhost:3000 (Ctrl+C stops both services)..."

(
  cd "${STUDIO_DIR}"
  NEXT_PUBLIC_AGENSTRUCT_CORE_URL="${CORE_URL}" exec npm run dev
) || fail_step "studio-start" "Agenstruct Studio exited with an error."

CURRENT_STEP="done"
