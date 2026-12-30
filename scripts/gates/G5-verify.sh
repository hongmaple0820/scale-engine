#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MODE="${G5_MODE:-full}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --mode)
      MODE="${2:-full}"
      shift 2
      ;;
    --affected)
      MODE="affected"
      shift
      ;;
    *)
      shift
      ;;
  esac
done

if [ "$MODE" = "affected" ]; then
  node "$ROOT/scripts/workflow/run-affected-tests.mjs"
  echo "[G5] incremental affected test validation completed"
  exit 0
fi

bash "$ROOT/scripts/workflow/verify.sh" --profile default
echo "[G5] repository validation completed"
