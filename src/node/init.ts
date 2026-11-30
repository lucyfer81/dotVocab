import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { curriculumStatements } from "../../scripts/build-curriculum-sql.mjs";
import type { SqliteDatabase } from "./sqlite";

export function initializeDatabase(db: SqliteDatabase, root: string): boolean {
  const connection = db.connection;
  return db.transaction(() => {
    const objects = connection.prepare("SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'").all();
    if (objects.some(({ name }) => name === "dotvocab_node_initialized")) return false;
    if (objects.length) {
      throw new Error("已有 SQLite 数据，已拒绝初始化。恢复的 D1 快照请核对版本后直接启动，勿重跑迁移。");
    }

    const directory = join(root, "migrations");
    for (const filename of readdirSync(directory).filter(name => name.endsWith(".sql")).sort()) {
      connection.exec(readFileSync(join(directory, filename), "utf8"));
    }
    const curriculum = JSON.parse(readFileSync(join(root, "data/curriculum/books.json"), "utf8"));
    connection.exec(curriculumStatements(curriculum).join(";\n"));
    // 标记、迁移和教材一起提交。再次执行 init 不会触碰既有进度。
    connection.exec("CREATE TABLE dotvocab_node_initialized (initialized_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);");
    connection.exec("INSERT INTO dotvocab_node_initialized DEFAULT VALUES;");
    return true;
  });
}
