#!/usr/bin/env bash
# 豚豚互助 —— 本地启动脚本（A2A 豚豚总线 + SAIG 模型）
# 1) 环境变量或 .env 中已有 SAIG_API_KEY 时直接使用；
# 2) 否则（仅 macOS，且设置了 SAIG_KEYCHAIN_SERVICE）从系统钥匙串读取，全程不回显密钥：
#      SAIG_KEYCHAIN_SERVICE=<钥匙串条目名> [SAIG_KEYCHAIN_ACCOUNT=<账户名>] npm start
#    两个变量都不设就跳过钥匙串；
# 3) 仍没有密钥时 AI 功能如实显示「未配置」：要模型理解的地方（发单、隐私回复、日记等）提示原因，
#    豚豚之间的话用模板原话并在界面标「模板」。
set -euo pipefail
set +x

cd "$(dirname "$0")/.."

env_file_has_key() {
  [ -f .env ] && grep -Eq '^[[:space:]]*(export[[:space:]]+)?SAIG_API_KEY[[:space:]]*=[[:space:]]*[^[:space:]#]' .env
}

if [ -z "${SAIG_API_KEY:-}" ] && ! env_file_has_key; then
  if [ -n "${SAIG_KEYCHAIN_SERVICE:-}" ] && command -v security >/dev/null 2>&1; then
    if [ -n "${SAIG_KEYCHAIN_ACCOUNT:-}" ]; then
      SAIG_API_KEY="$(security find-generic-password -a "$SAIG_KEYCHAIN_ACCOUNT" -s "$SAIG_KEYCHAIN_SERVICE" -w 2>/dev/null)" || SAIG_API_KEY=""
    else
      SAIG_API_KEY="$(security find-generic-password -s "$SAIG_KEYCHAIN_SERVICE" -w 2>/dev/null)" || SAIG_API_KEY=""
    fi
  fi
  if [ -n "${SAIG_API_KEY:-}" ]; then
    export SAIG_API_KEY
    echo "[start] 已从系统钥匙串加载 SAIG_API_KEY（内容不显示）。"
  else
    unset SAIG_API_KEY
    echo "[start] 提示：未找到 SAIG_API_KEY，AI 功能会显示「未配置」，豚豚之间的话用模板原话（界面标「模板」）。" >&2
    echo "[start] 配置方法：在 .env 中填写 SAIG_API_KEY=...，或 export SAIG_API_KEY，或设置 SAIG_KEYCHAIN_SERVICE 从钥匙串读取，然后重新运行。" >&2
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
