import { Hono } from "hono";
import type { Env } from "./platform";
import { adminAuth } from "./auth";
import { parseWordCsv } from "./csv";
import { DAILY_ITEM_COUNTS_SQL, dayEndMs, dayStr } from "./daily-list";
import { parseJsonBody } from "./http";
import { readParentDashboard } from "./parent-dashboard";
import { POOL_SENSES_SQL, readVocabulary } from "./vocabulary";

const admin = new Hono<{ Bindings: Env }>();
admin.use("*", adminAuth);

admin.get("/daily-mix", async (c) => {
  const week = Number(c.req.query("week") ?? 0);
  if (!Number.isInteger(week) || week < 0 || week > 5200) return c.json({ error: "周数无效" }, 400);
  const now = Date.now();
  const dayAt = (offset: number) => dayStr(now + offset * 86_400_000);
  const days = Array.from({ length: 7 }, (_, i) => dayAt(-7 * week - i));
  const tomorrow = dayAt(1);
  const db = c.env.DB;
  const [history, forecast] = await db.batch([
    db.prepare(`SELECT h.study_date AS day, h.user_id AS userId,
        COUNT(CASE WHEN i.kind='due' THEN 1 END) AS due,
        COUNT(CASE WHEN i.kind='new' THEN 1 END) AS fresh
      FROM daily_lists h LEFT JOIN daily_items i ON i.list_id=h.id
      WHERE h.study_date BETWEEN ? AND ? GROUP BY h.id`).bind(days[6], days[0]),
    db.prepare(`WITH pool AS (${POOL_SENSES_SQL}), candidates AS (
      SELECT u.id AS userId, COALESCE(q.daily_limit,10) AS quota,
        COUNT(CASE WHEN c.due_at <= ? THEN 1 END) AS due,
        COUNT(CASE WHEN p.sense_id IS NOT NULL AND c.sense_id IS NULL THEN 1 END) AS fresh
      FROM users u LEFT JOIN user_quotas q ON q.user_id=u.id
      LEFT JOIN pool p ON 1=1
      LEFT JOIN user_cards c ON c.user_id=u.id AND c.sense_id=p.sense_id
      GROUP BY u.id)
      SELECT userId, MIN(quota,due) AS due, MIN(MAX(quota-due,0),fresh) AS fresh
      FROM candidates`).bind(dayEndMs(tomorrow)),
  ]);
  c.header("Cache-Control", "no-store");
  return c.json({ days, history: history.results, tomorrow, forecast: forecast.results });
});

admin.get("/curriculum", async (c) => {
  const db = c.env.DB;
  const [units, quotas] = await Promise.all([
    db.prepare(`SELECT u.id, u.book, u.book_title, u.unit, p.unit_id IS NOT NULL AS open
      FROM curriculum_units u LEFT JOIN pool_units p ON p.unit_id = u.id
      ORDER BY u.book_order, u.book, u.unit`).all<{
        id: number; book: string; book_title: string; unit: number; open: number;
      }>(),
    db.prepare(`SELECT u.id AS userId, u.name, COALESCE(q.daily_limit, 10) AS "limit"
      FROM users u LEFT JOIN user_quotas q ON u.id = q.user_id ORDER BY u.id`).all(),
  ]);
  const books = new Map<string, { book: string; title: string; units: { id: number; unit: number; open: boolean }[] }>();
  for (const row of units.results) {
    const book = books.get(row.book) ?? { book: row.book, title: row.book_title, units: [] };
    book.units.push({ id: row.id, unit: row.unit, open: Boolean(row.open) });
    books.set(row.book, book);
  }
  return c.json({ books: [...books.values()], quotas: quotas.results });
});

admin.post("/pool", async (c) => {
  const body = await parseJsonBody<{unitIds: number[]}>(c);
  if (!Array.isArray(body?.unitIds) || !body.unitIds.length ||
      !body.unitIds.every(id => Number.isSafeInteger(id) && id > 0)) {
    return c.json({ error: "请选择有效单元" }, 400);
  }
  const ids = JSON.stringify([...new Set(body.unitIds)]);
  const db = c.env.DB;
  // D1 batch 共用一个事务。整批齐全才写入，重复加入不改变状态。
  const valid = "SELECT NOT EXISTS (SELECT value FROM json_each(?1) EXCEPT SELECT id FROM curriculum_units) AS ok";
  const [check] = await db.batch<{ok: number}>([
    db.prepare(valid).bind(ids),
    db.prepare(`INSERT OR IGNORE INTO pool_units(unit_id)
      SELECT value FROM json_each(?1) WHERE (${valid})`).bind(ids),
  ]);
  if (!check.results[0].ok) return c.json({ error: "所选单元不存在" }, 400);
  return c.json({ ok: true });
});

admin.put("/quota", async (c) => {
  const body = await parseJsonBody<{userId: number; limit: number}>(c);
  if (!body || !Number.isSafeInteger(body.userId) || body.userId <= 0 ||
      ![10,15,20].includes(body.limit)) return c.json({ error: "孩子或每日配额无效" }, 400);
  const result = await c.env.DB.prepare(`INSERT INTO user_quotas(user_id,daily_limit)
    SELECT id, ? FROM users WHERE id = ?
    ON CONFLICT(user_id) DO UPDATE SET daily_limit = excluded.daily_limit`)
    .bind(body.limit, body.userId).run();
  if (!result.meta.changes) return c.json({ error: "孩子不存在" }, 400);
  return c.json({ ok: true });
});

admin.get("/units", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, book, unit, sort_key FROM units ORDER BY sort_key, id"
  ).all();
  return c.json(results);
});

admin.post("/units", async (c) => {
  const body = await parseJsonBody<{ book: string; unit: string; sort_key?: number }>(c);
  if (!body) return c.json({ error: "请求体不是合法 JSON" }, 400);
  if (!body.book || !body.unit) return c.json({ error: "缺少 book/unit" }, 400);
  if (body.sort_key !== undefined && !Number.isInteger(body.sort_key)) {
    return c.json({ error: "sort_key 必须为整数" }, 400);
  }
  // 省略 sort_key：新建默认 0；已存在则保留旧值（COALESCE(?4)），
  // 杜绝重复建单元把排序悄悄归零、打乱孩子端星球顺序。
  const r = await c.env.DB.prepare(
    `INSERT INTO units (book, unit, sort_key) VALUES (?1, ?2, COALESCE(?3, 0))
     ON CONFLICT(book, unit) DO UPDATE SET sort_key = COALESCE(?4, units.sort_key)
     RETURNING id`
  ).bind(body.book, body.unit, body.sort_key ?? null, body.sort_key ?? null)
    .first<{ id: number }>();
  return c.json({ id: r?.id });
});

admin.post("/import", async (c) => {
  const body = await parseJsonBody<{ unit_id: number; csv: string }>(c);
  if (!body) return c.json({ error: "请求体不是合法 JSON" }, 400);
  if (!Number.isInteger(body.unit_id) || body.unit_id <= 0 || typeof body.csv !== "string" || !body.csv) {
    return c.json({ error: "缺少 unit_id/csv" }, 400);
  }
  const unit = await c.env.DB.prepare("SELECT id FROM units WHERE id=?")
    .bind(body.unit_id).first<{ id: number }>();
  if (!unit) return c.json({ error: "单元不存在" }, 404);
  const { rows, errors } = parseWordCsv(body.csv);
  let inserted = 0, updated = 0, linked = 0;
  for (const row of rows) {
    const existing = await c.env.DB.prepare("SELECT id FROM words WHERE term=?")
      .bind(row.term).first<{ id: number }>();
    let wordId: number;
    if (existing) {
      await c.env.DB.prepare(
        "UPDATE words SET pos=?, meaning_cn=?, example_en=?, example_cn=? WHERE id=?"
      ).bind(row.pos, row.meaning_cn, row.example_en, row.example_cn, existing.id).run();
      wordId = existing.id;
      updated++;
    } else {
      const ins = await c.env.DB.prepare(
        "INSERT INTO words (term, pos, meaning_cn, example_en, example_cn, created_at) VALUES (?,?,?,?,?,?) RETURNING id"
      ).bind(row.term, row.pos, row.meaning_cn, row.example_en, row.example_cn, Date.now())
        .first<{ id: number }>();
      wordId = ins!.id;
      inserted++;
    }
    const link = await c.env.DB.prepare(
      "INSERT OR IGNORE INTO unit_words (unit_id, word_id) VALUES (?,?)"
    ).bind(body.unit_id, wordId).run();
    if (link.meta.changes) linked++;
  }
  return c.json({ inserted, updated, linked, errors });
});

admin.get("/progress", async (c) => {
  const { results } = await c.env.DB.prepare(`
    WITH today AS (
      SELECT h.user_id, h.study_date AS day, h.daily_limit AS dailyLimit, ${DAILY_ITEM_COUNTS_SQL}
      FROM daily_lists h
      LEFT JOIN daily_items i ON i.list_id = h.id
      WHERE h.study_date = ?
      GROUP BY h.id
    ), pool_senses AS (${POOL_SENSES_SQL}), card_counts AS (
      SELECT c.user_id, COUNT(*) AS mastered, COUNT(p.sense_id) AS practiced
      FROM user_cards c LEFT JOIN pool_senses p ON p.sense_id = c.sense_id
      GROUP BY c.user_id
    )
    SELECT u.id, u.name, u.avatar,
           COALESCE(s.stars, 0) AS stars, COALESCE(s.streak_days, 0) AS streak_days,
           COALESCE(c.mastered, 0) AS mastered, COALESCE(c.practiced, 0) AS practiced,
           (SELECT COUNT(*) FROM pool_senses) AS poolTotal,
           d.day, d.dailyLimit, d.total, d.done, d.correction, d.pending
    FROM users u
    LEFT JOIN user_stats s ON s.user_id = u.id
    LEFT JOIN card_counts c ON c.user_id = u.id
    LEFT JOIN today d ON d.user_id = u.id
    ORDER BY u.id`
  ).bind(dayStr(Date.now())).all<{
    id: number; name: string; avatar: string; stars: number; streak_days: number; mastered: number;
    practiced: number; poolTotal: number;
    day: string | null; dailyLimit: number | null; total: number | null;
    done: number | null; correction: number | null; pending: number | null;
  }>();
  return c.json(results.map(({ day, dailyLimit, total, done, correction, pending, practiced, poolTotal, ...user }) => ({
    ...user,
    daily: day === null ? null : { day, limit: dailyLimit, total, done, correction, pending },
    pool: { practiced, total: poolTotal },
  })));
});

admin.get("/dashboard/:userId", async (c) => {
  const userId = Number(c.req.param("userId"));
  if (!Number.isSafeInteger(userId) || userId <= 0) return c.json({ error: "孩子编号无效" }, 400);

  const dashboard = await readParentDashboard(c.env.DB, userId, Date.now());
  if (!dashboard) return c.json({ error: "孩子不存在" }, 404);
  c.header("Cache-Control", "no-store");
  return c.json(dashboard);
});

admin.get("/vocabulary/:userId", async (c) => {
  const userId = Number(c.req.param("userId"));
  if (!Number.isSafeInteger(userId) || userId <= 0) return c.json({ error: "孩子编号无效" }, 400);

  const db = c.env.DB;
  const user = await db.prepare("SELECT id, name, avatar FROM users WHERE id = ?")
    .bind(userId).first<{ id: number; name: string; avatar: string }>();
  if (!user) return c.json({ error: "孩子不存在" }, 404);

  const today = dayStr(Date.now());
  const entries = await readVocabulary(db, userId);
  c.header("Cache-Control", "no-store");
  return c.json({ user, today, entries });
});

admin.post("/reset-progress", async (c) => {
  const body = await parseJsonBody<{ scope: string; unit_id?: number; book?: string; user_ids: number[]; deep?: boolean }>(c);
  if (!body) return c.json({ error: "请求体不是合法 JSON" }, 400);
  const user_ids = body.user_ids;
  if (!Array.isArray(user_ids) || user_ids.length === 0 ||
      !user_ids.every((n) => Number.isInteger(n) && n > 0)) {
    return c.json({ error: "user_ids 不合法" }, 400);
  }
  const placeholders = user_ids.map(() => "?").join(",");
  const deep = body.deep === true;

  let coverageSql: string;
  let coverageArgs: unknown[];
  // 掌握度按范围限定：只删范围内单词的 user_word_state
  let stateWordFilter = "";
  let stateExtraArgs: unknown[] = [];
  if (body.scope === "unit") {
    if (!Number.isInteger(body.unit_id) || (body.unit_id as number) <= 0) return c.json({ error: "缺少 unit_id" }, 400);
    coverageSql = `DELETE FROM user_unit_word_seen WHERE user_id IN (${placeholders}) AND unit_id = ?`;
    coverageArgs = [...user_ids, body.unit_id];
    stateWordFilter = ` AND word_id IN (SELECT word_id FROM unit_words WHERE unit_id = ?)`;
    stateExtraArgs = [body.unit_id];
  } else if (body.scope === "book") {
    if (!body.book || !body.book.trim()) return c.json({ error: "缺少 book" }, 400);
    coverageSql = `DELETE FROM user_unit_word_seen WHERE user_id IN (${placeholders}) AND unit_id IN (SELECT id FROM units WHERE book = ?)`;
    coverageArgs = [...user_ids, body.book];
    stateWordFilter = ` AND word_id IN (SELECT word_id FROM unit_words WHERE unit_id IN (SELECT id FROM units WHERE book = ?))`;
    stateExtraArgs = [body.book];
  } else if (body.scope === "global") {
    coverageSql = `DELETE FROM user_unit_word_seen WHERE user_id IN (${placeholders})`;
    coverageArgs = [...user_ids];
  } else {
    return c.json({ error: "scope 不合法" }, 400);
  }

  const db = c.env.DB;
  const stmts = [db.prepare(coverageSql).bind(...coverageArgs)];
  if (deep) {
    stmts.push(db.prepare(
      `DELETE FROM user_word_state WHERE user_id IN (${placeholders})${stateWordFilter}`
    ).bind(...user_ids, ...stateExtraArgs));
    stmts.push(db.prepare(
      `DELETE FROM wrong_answer_events WHERE user_id IN (${placeholders})${stateWordFilter}`
    ).bind(...user_ids, ...stateExtraArgs));
    stmts.push(db.prepare(
      `UPDATE user_stats SET stars=0, streak_days=0, last_play_date=NULL WHERE user_id IN (${placeholders})`
    ).bind(...user_ids));
  }
  // 卡片和清单按人维护。只有全局深度重置才清空这些记录。
  if (deep && body.scope === "global") {
    // 深度重置覆盖新世界表（计划任务 7 验收点：全局重置+深度必须连 FSRS 卡与每日记录一起清）：
    //   - user_cards：该孩子的 FSRS 卡（首页"已学词"口径随之归零）；
    //   - daily_lists：list_id→daily_items 为 ON DELETE CASCADE，删清单连带删条目；
    //     answer_events.item_id 也 ON DELETE CASCADE 指向条目——挂条目的每日事件随清单级联消失；
    //   - answer_events：显式按人再清一遍，兜住 item_id 为 NULL 的自主加练事件
    //     （加练不经清单/条目，级联够不着）。
    // 顺序无副作用：D1 batch 单事务。只按 user_ids 清个人状态，不碰
    // pool_units/user_quotas/curriculum_*/users（不得误清另一个孩子或共享池——计划原文约束）。
    stmts.push(db.prepare(
      `DELETE FROM user_cards WHERE user_id IN (${placeholders})`
    ).bind(...user_ids));
    stmts.push(db.prepare(
      `DELETE FROM daily_lists WHERE user_id IN (${placeholders})`
    ).bind(...user_ids));
    stmts.push(db.prepare(
      `DELETE FROM answer_events WHERE user_id IN (${placeholders})`
    ).bind(...user_ids));
  }
  const results = await db.batch(stmts);
  return c.json({
    ok: true,
    deleted: results[0].meta.changes ?? 0,
    state_deleted: deep ? (results[1].meta.changes ?? 0) : 0,
    events_deleted: deep ? (results[2].meta.changes ?? 0) : 0,
    stats_reset: deep ? (results[3].meta.changes ?? 0) : 0,
  });
});

admin.get("/words", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, term, pos, meaning_cn, example_en, example_cn FROM words ORDER BY term"
  ).all();
  return c.json(results);
});

admin.put("/words/:id", async (c) => {
  const body = await parseJsonBody<{ pos: string | null; meaning_cn: string; example_en: string | null; example_cn: string | null }>(c);
  if (!body) return c.json({ error: "请求体不是合法 JSON" }, 400);
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: "id 不合法" }, 400);
  if (typeof body.meaning_cn !== "string" || !body.meaning_cn.trim()) {
    return c.json({ error: "缺少 meaning_cn" }, 400);
  }
  for (const k of ["pos", "example_en", "example_cn"] as const) {
    if (body[k] != null && typeof body[k] !== "string") return c.json({ error: `${k} 不合法` }, 400);
  }
  const updated = await c.env.DB.prepare(
    "UPDATE words SET pos=?, meaning_cn=?, example_en=?, example_cn=? WHERE id=? RETURNING id"
  ).bind(body.pos ?? null, body.meaning_cn, body.example_en ?? null, body.example_cn ?? null, id)
    .first<{ id: number }>();
  if (!updated) return c.json({ error: "单词不存在" }, 404);
  return c.json({ ok: true });
});

admin.delete("/words/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  // Cascade so deleting a word doesn't leave orphans that would inflate unit
  // totals (home progress) or mastered counts.
  await db.batch([
    db.prepare("DELETE FROM user_unit_word_seen WHERE word_id=?").bind(id),
    db.prepare("DELETE FROM user_word_state WHERE word_id=?").bind(id),
    db.prepare("DELETE FROM unit_words WHERE word_id=?").bind(id),
    db.prepare("DELETE FROM wrong_answer_events WHERE word_id=?").bind(id),
    db.prepare("DELETE FROM words WHERE id=?").bind(id),
  ]);
  return c.json({ ok: true });
});

export { admin };
