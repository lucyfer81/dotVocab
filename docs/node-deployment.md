# dotVocab：本机与单台 VPS

Node 入口支持 **Node.js 22.18.0 及以上**，VPS 建议用 Node.js 24 LTS。它和
Cloudflare Worker 共用 API、页面和 `public/`；两端可同时运行，SQLite/本地音频和
D1/KV 的数据各自独立，无同步。Worker 仍用 `npm run dev`、`npm test`、`npm run deploy`。

## 本机启动

```sh
npm ci
npm run build:node
export DOTVOCAB_DATA_DIR="$PWD/.dotvocab"
export ADMIN_TOKEN="$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
npm run init:node
npm run start:node
```

打开 `http://127.0.0.1:3000/xct` 或 `/lcl`。首次初始化会建表、预置两位孩子并装载仓库
教材。用 `ADMIN_TOKEN` 登录 `/admin` 后开放所需单元，再让孩子打开当天清单。

日常启动也可以用 `sh scripts/start-node.sh`：自动检查 Node 版本与构建产物（缺失时
补构建）、确认数据库存在（绝不自动初始化或迁移），并在 `.env` 与环境变量都没有
`ADMIN_TOKEN` 时生成一份保存到数据目录 `admin-token`（0600），之后每次启动复用。

| 环境变量 | 用途 / 默认值 |
| --- | --- |
| `DOTVOCAB_DATA_DIR` | 持久化目录；默认仓库根目录下 `.dotvocab/`。包含 `dotvocab.sqlite`（运行中可有 `-wal` / `-shm`）和 `audio/`（MP3 缓存）。 |
| `HOST` / `PORT` | HTTP 监听地址和端口；默认 `127.0.0.1` / `3000`。 |
| `ADMIN_TOKEN` | 管理接口的 `X-Admin-Token`；未设置时管理接口返回 401。请保存这个值以便后续登录。 |
| `AZURE_TTS_KEY` / `AZURE_TTS_REGION` | Azure Speech 凭据和区域；未设置时仍可读取已有音频缓存，缓存未命中的请求返回 502。 |

## VPS

1. 把 `npm run build:node` 的产物 `dist/node/server.mjs` 和 `public/`、`migrations/`、
   `data/curriculum/books.json` 按仓库相对路径放到 `/opt/dotvocab`。启动只需 Node，
   不需安装 `node_modules`、Wrangler 或配置 Cloudflare 账号。
2. 创建服务用户 `dotvocab`，令 `/var/lib/dotvocab` 归该用户所有（权限 `0700`），
   并在首次部署时初始化：

   ```sh
   sudo -u dotvocab env DOTVOCAB_DATA_DIR=/var/lib/dotvocab \
     /usr/bin/node /opt/dotvocab/dist/node/server.mjs --init
   ```

3. 用 systemd 管理单个 Node 进程。将上表变量存入 `/etc/dotvocab.env`（`0600`，
   `DOTVOCAB_DATA_DIR=/var/lib/dotvocab`），在 `dotvocab.service` 中配置：

   ```ini
   [Unit]
   After=network.target

   [Service]
   User=dotvocab
   WorkingDirectory=/opt/dotvocab
   EnvironmentFile=/etc/dotvocab.env
   ExecStart=/usr/bin/node /opt/dotvocab/dist/node/server.mjs
   Restart=on-failure

   [Install]
   WantedBy=multi-user.target
   ```

   按实际安装位置替换 `/usr/bin/node`，执行 `sudo systemctl daemon-reload` 和
   `sudo systemctl enable --now dotvocab`。用 `curl http://127.0.0.1:3000/api/health`
   检查进程；对外由 HTTPS 反向代理转发到该地址，保留原有 URL 路径。

## 备份与恢复

- SQLite 在线备份用 `sqlite3 /var/lib/dotvocab/dotvocab.sqlite '.backup /备份目录/dotvocab-日期.sqlite'`
  （需要 SQLite CLI）。不要在运行中直接复制主库文件，最新提交可能仍在 WAL 中。
  也可停服务后复制整个持久化目录。音频可另行备份 `audio/`，也可在恢复后重新生成。
- 恢复时先停服务，把备份恢复到干净的持久化目录，文件命名为 `dotvocab.sqlite`，
  确认运行用户权限后启动。普通启动不执行迁移。
- `npm run init:node` 只初始化空库；重复执行会跳过已初始化的 Node 库，并拒绝已有
  数据的其他库。**恢复已应用 `0003_curriculum_daily.sql` 的 D1 快照时，不要再次执行
  该迁移**：末尾四条 `DELETE` 是一次性清理旧进度。核对快照的 `d1_migrations` 或
  实际表结构，确认版本和教材数据匹配后直接启动。这里不涉及生产数据迁移。
