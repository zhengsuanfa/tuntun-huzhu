#!/bin/bash
# 把一次录制放到另一台 Mac（默认 Tailscale 上的 Mac mini）去跑，录完把新生成的文件拉回本机同样的位置。
#
# 用法（在项目根目录下）：
#   bash scripts/video/remote-record.sh scripts/video/q12.mjs [参数…]
#   bash scripts/video/remote-record.sh --check            # 只同步并检查远端环境
#
# 做的事：
#   1. rsync 整个项目（含 .git、node_modules、.env，不打印内容）到远端 ~/video-remote/<父目录指纹>/<项目名>/
#   2. 在远端项目根目录运行 node <脚本> [参数…]；远端有自己的录制位排队（同时最多 3 个）
#   3. 把这次运行期间远端新写出的文件（成片、字幕、讲稿等，含项目外的 ../提交视频/）拉回本机对应位置
# 远端主机：环境变量 VIDEO_REMOTE（必填，形如 user@host）。需要已配好免密 ssh。
set -euo pipefail
HOST="${VIDEO_REMOTE:?请设置 VIDEO_REMOTE=user@host（远端录屏主机）}"
ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
NAME="$(basename "$ROOT")"
PARENT="$(dirname "$ROOT")"
TAG="$(printf %s "$PARENT" | shasum | cut -c1-8)"
RBASE="video-remote/$TAG"
RROOT="$RBASE/$NAME"
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=30 "$HOST")
RPATH='export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH'

echo "[remote] 同步 $NAME → $HOST:~/$RROOT"
"${SSH[@]}" "mkdir -p ~/$RROOT"
rsync -a --exclude '.DS_Store' "$ROOT/" "$HOST:$RROOT/"

if [ "${1:-}" = "--check" ]; then
  "${SSH[@]}" "$RPATH; cd ~/$RROOT && echo node \$(node -v) && node -e \"require('playwright-core'); console.log('playwright-core ok')\" && git rev-parse --short HEAD && (git ls-remote origin HEAD >/dev/null 2>&1 && echo 'ls-remote ok' || echo 'ls-remote 失败（私有仓库可能没登录）') && test -f .env && echo '.env ok'"
  exit 0
fi

[ $# -ge 1 ] || { echo "用法: $0 <脚本路径> [参数…] | --check"; exit 2; }
MARK=".mark-$$-$RANDOM"
ARGS=""; for a in "$@"; do ARGS+=" $(printf %q "$a")"; done
"${SSH[@]}" "touch ~/$RBASE/$MARK"
set +e
"${SSH[@]}" "$RPATH; cd ~/$RROOT && node$ARGS"
CODE=$?
set -e
LIST="$(mktemp)"
"${SSH[@]}" "cd ~/$RBASE && find . -type f -newer $MARK ! -name '.mark-*' ! -path '*/node_modules/*' ! -path '*/.git/*' ! -name '*.tmp' | sed 's#^\./##'; rm -f $MARK" > "$LIST"
if [ -s "$LIST" ]; then
  echo "[remote] 拉回 $(wc -l < "$LIST" | tr -d ' ') 个新文件："; sed 's/^/  /' "$LIST"
  rsync -a --files-from="$LIST" "$HOST:$RBASE/" "$PARENT/"
fi
rm -f "$LIST"
echo "[remote] 远端退出码 $CODE"
exit $CODE
