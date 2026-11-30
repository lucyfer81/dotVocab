import assert from "node:assert/strict";
import { test } from "node:test";
import { SqliteDatabase } from "../src/node/sqlite.ts";

test("SQLite 批次按顺序执行并返回 RETURNING、读取结果和每条语句的 changes", async (t) => {
  const db = new SqliteDatabase(":memory:");
  t.after(() => db.connection.close());
  db.connection.exec("CREATE TABLE entries (id INTEGER PRIMARY KEY, name TEXT UNIQUE)");

  const stmt = db.prepare("INSERT INTO entries (id, name) VALUES (?2, ?1) RETURNING id, name");
  const [insert, read, noChange, cte] = await db.batch([
    stmt.bind("first", 5),
    db.prepare(`SELECT id, name, '?2' AS literal FROM entries WHERE name = ?1 OR name = ?1 -- ?9
                /* ?3 */`).bind("first"),
    db.prepare("INSERT OR IGNORE INTO entries (id, name) VALUES (?, ?)").bind(5, "ignored"),
    db.prepare("WITH next(name) AS (VALUES (?)) UPDATE entries SET name = (SELECT name FROM next) WHERE id = ?2 RETURNING name")
      .bind("changed", 5),
  ]);
  assert.deepEqual(insert, { results: [{ id: 5, name: "first" }], meta: { changes: 1 } });
  assert.deepEqual(read, { results: [{ id: 5, name: "first", literal: "?2" }], meta: { changes: 0 } });
  assert.deepEqual(noChange, { results: [], meta: { changes: 0 } });
  assert.deepEqual(cte, { results: [{ name: "changed" }], meta: { changes: 1 } });
  assert.deepEqual(await stmt.bind("second", 6).first(), { id: 6, name: "second" });
  assert.equal(await db.prepare("SELECT id FROM entries WHERE id = ?").bind(9).first(), null);
  assert.deepEqual(await db.prepare("SELECT ?2 AS second, ? AS third, ?1 AS first").bind(1, 2, 3).first(),
    { second: 2, third: 3, first: 1 });
});

test("SQLite 外键失败回滚整个批次，后续批次可重试且外键级联正常", async (t) => {
  const db = new SqliteDatabase(":memory:");
  t.after(() => db.connection.close());
  db.connection.exec(`
    CREATE TABLE parents (id INTEGER PRIMARY KEY);
    CREATE TABLE children (parent_id INTEGER REFERENCES parents(id) ON DELETE CASCADE);
  `);
  const parent = db.prepare("INSERT INTO parents VALUES (?)").bind(1);
  const child = db.prepare("INSERT INTO children VALUES (?)");
  await assert.rejects(db.batch([parent, child.bind(1), child.bind(2)]), /FOREIGN KEY constraint failed/);
  for (const table of ["parents", "children"]) {
    assert.deepEqual((await db.prepare(`SELECT * FROM ${table}`).all()).results, []);
  }

  await db.batch([parent, child.bind(1), child.bind(1)]);
  const deleted = await db.prepare("DELETE FROM parents WHERE id = ?").bind(1).run();
  assert.equal(deleted.meta.changes, 1);
  assert.deepEqual((await db.prepare("SELECT * FROM children").all()).results, []);
});
