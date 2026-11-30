#!/bin/sh
# dotVocab 本机 Node 入口启动脚本。
#
# 用法：
#   sh scripts/start-node.sh          # 前台启动（Ctrl+C 停止）
#   可用环境变量：DOTVOCAB_DATA_DIR、HOST、PORT、ADMIN_TOKEN（均可选）
#
# 脚本职责（其余交给 npm run start:node）：
#   1. 检查 Node 版本（本机入口要求 ≥ 22.18.0）与依赖、构建产物；
#   2. 检查 SQLite 数据库存在。绝不自动初始化或迁移：全新安装先跑
#      npm run init:node；恢复的 D1 快照核对版本后直接放入数据目录；
#   3. ADMIN_TOKEN 取值顺序：环境变量 → .env → 数据目录 admin-token 文件；
#      都没有时生成一份并保存（0600），之后每次启动复用。
#   .env（Azure TTS 等）由 start:node 的 --env-file-if-exists 自动加载。

set -eu
cd "$(dirname "$0")/.."

command -v node >/dev/null 2>&1 || { echo "错误：未找到 node，本机入口需要 Node.js ≥ 22.18.0" >&2; exit 1; }
node -e 'const [maj, min] = process.versions.node.split(".").map(Number);
if (maj < 22 || (maj === 22 && min < 18)) {
  console.error(`错误：Node ${process.versions.node} 过旧，本机入口需要 ≥ 22.18.0`);
  process.exit(1);
}'

[ -d node_modules ] || { echo "错误：缺 node_modules，先执行 npm ci" >&2; exit 1; }
if [ ! -f dist/node/server.mjs ]; then
  echo "构建产物缺失，执行 npm run build:node …"
  npm run build:node
fi

data_dir=${DOTVOCAB_DATA_DIR:-.dotvocab}
db="$data_dir/dotvocab.sqlite"
if [ ! -f "$db" ]; then
  echo "错误：找不到数据库 $db" >&2
  echo "  全新安装：npm run init:node（建表并预置孩子与教材）" >&2
  echo "  恢复 D1 快照：核对迁移账本后放入本路径直接启动，勿重跑 0003_curriculum_daily.sql（见 docs/node-deployment.md）" >&2
  exit 1
fi

if [ -z "${ADMIN_TOKEN:-}" ] && ! grep -q '^ADMIN_TOKEN=' .env 2>/dev/null; then
  token_file="$data_dir/admin-token"
  if [ ! -f "$token_file" ]; then
    node -e 'require("node:fs").writeFileSync(process.argv[1],
      require("node:crypto").randomBytes(32).toString("hex"), { mode: 0o600 });' "$token_file"
    chmod 600 "$token_file"
    echo "已生成管理令牌并保存到 $token_file（登录 /admin 用，值不回显）"
  fi
  ADMIN_TOKEN=$(cat "$token_file")
  export ADMIN_TOKEN
fi

echo "数据目录：$data_dir"
exec npm run start:node
