import { serve } from "@hono/node-server";
import { once } from "node:events";
import { stat, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../app";
import type { Env } from "../platform";
import { fileAssets, rewriteManifest } from "./assets";
import { fileAudioCache } from "./audio-cache";
import { initializeDatabase } from "./init";
import { SqliteDatabase } from "./sqlite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dataDirectory = resolve(process.env.DOTVOCAB_DATA_DIR || join(root, ".dotvocab"));
const dbPath = join(dataDirectory, "dotvocab.sqlite");

async function main() {
  if (process.argv[2] === "--init") {
    await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
    const db = new SqliteDatabase(dbPath);
    try {
      console.log(`${initializeDatabase(db, root) ? "已初始化" : "已经初始化"}：${dbPath}`);
    } finally {
      db.connection.close();
    }
    return;
  }

  const port = Number(process.env.PORT ?? "3000");
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("PORT 必须是 0–65535 的整数");
  const hostname = process.env.HOST || "127.0.0.1";
  const dbFile = await stat(dbPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!dbFile?.isFile()) {
    throw new Error(`找不到 SQLite 数据库：${dbPath}。请先运行 npm run init:node。`);
  }

  const db = new SqliteDatabase(dbPath);
  try {
    // 启动时只检查基本表，绝不自动运行迁移（包括恢复来的 D1 文件）。
    db.connection.prepare("SELECT 1 FROM daily_items, answer_events, curriculum_senses LIMIT 0").all();
    const env: Env = {
      DB: db,
      ASSETS: await fileAssets(join(root, "public")),
      AUDIO: await fileAudioCache(join(dataDirectory, "audio")),
      ADMIN_TOKEN: process.env.ADMIN_TOKEN ?? "",
      AZURE_TTS_KEY: process.env.AZURE_TTS_KEY ?? "",
      AZURE_TTS_REGION: process.env.AZURE_TTS_REGION ?? "",
    };
    const app = createApp(rewriteManifest);
    const server = serve({
      fetch: (request) => app.fetch(request, env),
      hostname,
      port,
      overrideGlobalObjects: false,
    }, ({ address, family, port }) => {
      const host = family === "IPv6" ? `[${address}]` : address;
      console.log(`dotVocab Node: http://${host}:${port}`);
    });
    await once(server, "listening");
    const stop = () => {
      if (server.listening) server.close(() => db.connection.close());
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch (error) {
    db.connection.close();
    throw error;
  }
}

await main();
