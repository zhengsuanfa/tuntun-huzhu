#!/usr/bin/env bash
# 无密钥时的「模型联调模式」：同时启动本地模拟模型（8617）和豚豚服务（8616），所有 AI 功能走模拟模型。
# 真实验收请用 npm start（读取 SAIG_API_KEY）+ npm run smoke:saig。
set -euo pipefail
cd "$(dirname "$0")/.."
MOCK_PORT="${MOCK_LLM_PORT:-8617}"
node scripts/mock-llm.mjs --port "$MOCK_PORT" &
MOCK_PID=$!
trap 'kill $MOCK_PID 2>/dev/null || true' EXIT INT TERM
sleep 0.5
echo "[dev-mock] 模型请求将发往本地模拟模型 http://127.0.0.1:$MOCK_PORT/v1（不是真实 SAIG）"
AI_PROVIDER=saig SAIG_BASE_URL="http://127.0.0.1:$MOCK_PORT/v1" SAIG_MODEL=mock-qwen SAIG_API_KEY=mock node server/index.js "$@"
