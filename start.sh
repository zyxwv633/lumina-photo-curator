#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

cleanup() {
  echo ""
  echo "Shutting down Lumina..."
  [[ -n "${BACK_PID:-}" ]] && kill "$BACK_PID" 2>/dev/null || true
  [[ -n "${FRONT_PID:-}" ]] && kill "$FRONT_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "Starting Lumina backend on http://localhost:8000 ..."
(
  cd "$ROOT_DIR/backend"
  source .venv/bin/activate
  exec uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
) &
BACK_PID=$!

echo "Starting Lumina frontend on http://localhost:5173 ..."
(
  cd "$ROOT_DIR/frontend"
  exec npm run dev -- --host 127.0.0.1 --port 5173
) &
FRONT_PID=$!

echo ""
echo "  Lumina Photo Studio is running at http://localhost:5173"
echo "  Press Ctrl+C to stop."
echo ""

wait
