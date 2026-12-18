#!/usr/bin/env bash
# 豚豚互助 —— 本地启动脚本（A2A 豚豚总线 + SAIG 模型）
# 1) 环境变量或 .env 中已有 SAIG_API_KEY 时直接使用；
# 2) 否则（仅 macOS）尝试从系统钥匙串读取，全程不回显密钥；
# 3) 仍没有密钥时只停用 AI 功能，豚豚互助单流程照常可用（规则解析兜底）。
set -euo pipefail
set +x

cd "$(dirname "$0")/.."

env_file_has_key() {
  [ -f .env ] && grep -Eq '^[[:space:]]*(export[[:space:]]+)?SAIG_API_KEY[[:space:]]*=[[:space:]]*[^[:space:]#]' .env
}

if [ -z "${SAIG_API_KEY:-}" ] && ! env_file_has_key; then
  if command -v security >/dev/null 2>&1; then
    SAIG_API_KEY="$(security find-generic-password -a qidu -s SAIG-2026-Claude-Code -w 2>/dev/null)" || SAIG_API_KEY=""
  fi
  if [ -n "${SAIG_API_KEY:-}" ]; then
    export SAIG_API_KEY
    echo "[start] 已从系统钥匙串加载 SAIG_API_KEY（内容不显示）。"
  else
    unset SAIG_API_KEY
    echo "[start] 提示：未找到 SAIG_API_KEY，AI 功能将停用；豚豚互助单流程照常可用（规则解析兜底）。" >&2
    echo "[start] 配置方法：在 .env 中填写 SAIG_API_KEY=...，或 export SAIG_API_KEY 后重新运行。" >&2
  fi
fi

if ! command -v node >/dev/null 2>&1; then
  echo "[start] 未找到 Node.js，请先安装 Node 22.13 及以上版本。" >&2
  exit 1
fi
# 数据库用 Node 自带的 SQLite（node:sqlite），需要 Node 22.13+
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'; then
  echo "[start] 当前 Node $(node -v) 太旧：数据库需要 Node 22.13 及以上版本（自带 SQLite）。" >&2
  exit 1
fi

exec node server/index.js "$@"
