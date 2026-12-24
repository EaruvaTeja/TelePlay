#!/usr/bin/env bash
# U5.1: backend verification, run from anywhere. Runs every check in order and reports each one,
# then exits non-zero if any failed. Use PYTHON=/path/to/python to pick the interpreter
# (default: python3). Dependencies: pip install -r backend/requirements-dev.txt
set -u
cd "$(dirname "$0")/.." || exit 2
PY="${PYTHON:-python3}"
failed=0

run() {
  local name="$1"; shift
  echo "== ${name}: $*"
  if "$@"; then
    echo "PASS ${name}"
  else
    echo "FAIL ${name}"
    failed=$((failed + 1))
  fi
  echo
}

run "pytest" "$PY" -m pytest -q
run "ruff" "$PY" -m ruff check .
run "mypy" "$PY" -m mypy app

if [ "$failed" -gt 0 ]; then
  echo "backend verify: ${failed} check(s) failed"
  exit 1
fi
echo "backend verify: all checks passed"
