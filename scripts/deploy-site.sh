#!/usr/bin/env bash
# 双托管站点部署入口（PowerShell 用户用 deploy-site.ps1，Windows CMD 用 release-both.cmd）
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec node "$SCRIPT_DIR/deploy-site.mjs" "$@"
