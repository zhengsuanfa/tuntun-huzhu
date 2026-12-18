#!/usr/bin/env bash
# 把 SAIG API Key 安全写入 .env：输入不回显、不打印、不进命令历史，文件权限 600。
# 用法：npm run set-key（或 bash scripts/set-key.sh），按提示粘贴 Key 后回车。
set -euo pipefail
set +x
cd "$(dirname "$0")/.."
[ -f .env ] || cp .env.example .env
chmod 600 .env
printf "请粘贴 SAIG API Key（输入时不显示），回车结束: "
IFS= read -rs KEY
printf "\n"
KEY="$(printf '%s' "$KEY" | tr -d '[:space:]')"
if [ -z "$KEY" ]; then
  echo "没有输入任何内容，.env 未修改。" >&2
  exit 1
fi
# 通过标准输入交给 node 写文件：Key 不出现在命令行参数或环境变量里
printf '%s' "$KEY" | node -e '
const fs = require("fs");
let k = "";
process.stdin.on("data", (d) => (k += d)).on("end", () => {
  const f = ".env";
  const re = /^[ \t]*(export[ \t]+)?SAIG_API_KEY[ \t]*=.*$/m;
  let t = fs.readFileSync(f, "utf8");
  const line = "SAIG_API_KEY=" + k;
  t = re.test(t) ? t.replace(re, () => line) : t.replace(/\n?$/, "\n") + line + "\n";
  fs.writeFileSync(f, t, { mode: 0o600 });
});'
unset KEY
echo "已写入 .env（内容不显示，文件权限 600）。下一步可运行：npm run smoke:saig"
