import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../dist/node/server.mjs", import.meta.url));
const adminHeaders = { "X-Admin-Token": "node-test-token" };

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "dotvocab-node-"));
  const database = join(directory, "dotvocab.sqlite");
  const env = {
    ...process.env,
    DOTVOCAB_DATA_DIR: directory,
    HOST: "127.0.0.1",
    PORT: "0",
    ADMIN_TOKEN: adminHeaders["X-Admin-Token"],
    AZURE_TTS_KEY: "",
    AZURE_TTS_REGION: "",
  };
  const servers = [];
  t.after(async () => {
    await Promise.all(servers.map(({ stop }) => stop()));
    await rm(directory, { recursive: true, force: true });
  });

  return {
    directory,
    database,
    init() {
      return spawnSync(process.execPath, [entry, "--init"], { env, encoding: "utf8", timeout: 10_000 });
    },
    async start({ preload, variables } = {}) {
      const args = preload ? ["--import", preload, entry] : [entry];
      const child = spawn(process.execPath, args, {
        env: { ...env, ...variables },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const closed = once(child, "close");
      const server = {
        log: "",
        async stop() {
          if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
          return closed;
        },
      };
      servers.push(server);
      child.stderr.on("data", chunk => { server.log += chunk; });
      child.stdout.setEncoding("utf8");
      let output = "";
      let timer;
      const origin = await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Node 启动超时：${server.log}`)), 10_000);
        closed.then(([code]) => reject(new Error(`Node 启动失败 (${code})：${server.log}`)), reject);
        child.stdout.on("data", (chunk) => {
          output += chunk;
          const match = output.match(/^dotVocab Node: (http:\/\/\S+)$/m);
          if (match) resolve(match[1]);
        });
      }).finally(() => clearTimeout(timer));
      return {
        stop: server.stop,
        request: (path, options) => fetch(origin + path, options),
      };
    },
  };
}

async function json(server, path, { method = "GET", body, headers, status = 200 } = {}) {
  const response = await server.request(path, {
    method,
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  assert.equal(response.status, status, `${method} ${path}: ${text}`);
  assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/);
  return JSON.parse(text);
}

function initialize(fixture) {
  const result = fixture.init();
  assert.equal(result.status, 0, result.stderr || result.error?.message);
}

function inspect(path, query) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare(query).all().map(row => ({ ...row }));
  } finally {
    db.close();
  }
}

test("Node HTTP 入口：PWA、静态资源、管理页、SPA 和 API 回退", async (t) => {
  const data = await fixture(t);
  initialize(data);
  const server = await data.start();
  assert.deepEqual(await json(server, "/api/health"), { ok: true });
  assert.deepEqual((await json(server, "/api/users")).map(user => user.name), ["哥哥", "弟弟"]);

  for (const [route, manifest] of [["/", "/manifest.json"], ["/xct", "/manifest-xct.json"], ["/lcl", "/manifest-lcl.json"]]) {
    const page = await server.request(route);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type"), /^text\/html\b/);
    assert.deepEqual((await page.text()).match(/<link rel="manifest"[^>]+>/g)?.map(link =>
      link.match(/href="([^"]+)"/)?.[1]), [manifest]);
    const { start_url, display, id } = await json(server, manifest);
    assert.equal(start_url, route);
    assert.equal(display, "standalone");
    if (route !== "/") {
      assert.equal(id, route);
      assert.equal(page.headers.get("etag"), null);
    }
  }

  const redirect = await server.request("/admin.html?tab=progress", { redirect: "manual" });
  assert.equal(redirect.status, 307);
  assert.equal(redirect.headers.get("location"), "/admin?tab=progress");
  const admin = await server.request("/admin");
  assert.equal(admin.status, 200);
  assert.match(await admin.text(), /共享学习池与家长后台/);
  const asset = await server.request("/icons/icon-192.png");
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get("content-type"), "image/png");
  const png = new Uint8Array(await asset.arrayBuffer());
  assert.deepEqual([...png.slice(0, 4)], [137, 80, 78, 71]);
  const cached = await server.request("/icons/icon-192.png", { headers: { "If-None-Match": asset.headers.get("etag") } });
  assert.equal(cached.status, 304);
  const head = await server.request("/xct", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  const fallback = await server.request("/some/client/route");
  assert.equal(fallback.status, 200);
  assert.match(await fallback.text(), /<main id="app">/);
  assert.equal((await server.request("/some/client/route", { method: "POST" })).status, 405);

  for (const method of ["GET", "POST"]) {
    assert.deepEqual(await json(server, "/api/unknown", { method, status: 404 }), { error: "not_found" });
  }
  assert.deepEqual(await json(server, "/api/admin/unknown", { headers: adminHeaders, status: 404 }), { error: "not_found" });
  for (const headers of [undefined, { "X-Admin-Token": "incorrect" }]) {
    assert.deepEqual(await json(server, "/api/admin/curriculum", { headers, status: 401 }), { error: "未授权" });
  }
  const { books, quotas } = await json(server, "/api/admin/curriculum", { headers: adminHeaders });
  assert.equal(books.flatMap(book => book.units).length, 52);
  assert.deepEqual(quotas.map(quota => quota.limit), [10, 10]);

  const postUnit = (body) => json(server, "/api/admin/units", { method: "POST", body, headers: adminHeaders });
  const created = await postUnit({ book: "Fixture", unit: "1", sort_key: 4 });
  assert.ok(Number.isInteger(created.id));
  assert.deepEqual(await postUnit({ book: "Fixture", unit: "1" }), created);
  assert.deepEqual(await json(server, "/api/admin/units", { headers: adminHeaders }),
    [{ id: created.id, book: "Fixture", unit: "1", sort_key: 4 }]);
});

test("并发每日作答与同一 eventId 重试只调度一次、只奖一次；进度跨重启保留", async (t) => {
  const data = await fixture(t);
  initialize(data);
  const server = await data.start();
  const { books } = await json(server, "/api/admin/curriculum", { headers: adminHeaders });
  await json(server, "/api/admin/pool", {
    method: "POST", body: { unitIds: [books[0].units[0].id] }, headers: adminHeaders,
  });
  const open = () => json(server, "/api/daily/open", { method: "POST", body: { userId: 1 } });
  const [firstList, concurrentList] = await Promise.all([open(), open()]);
  assert.deepEqual(firstList, concurrentList);
  assert.ok(firstList.items.length >= 2);
  const [item, secondItem] = firstList.items;
  const answer = (service, body) => json(service, "/api/daily/answer", { method: "POST", body });
  const attempt = (item, eventId, answer = item.accepted[0]) => ({
    userId: 1, itemId: item.id, eventId, action: "spell", answer,
  });

  const attempts = ["first-1", "first-2"].map(eventId => attempt(item, eventId));
  const results = await Promise.all(attempts.map(body => answer(server, body)));
  const winners = results.filter(result => result.applied);
  assert.equal(winners.length, 1);
  const [winner] = winners;
  assert.equal(winner.stage, "first");
  assert.equal(winner.rating, "Good");
  assert.equal(winner.starsAwarded, 1);
  const retry = attempts.find(body => body.eventId === winner.eventId);
  for (const result of await Promise.all([answer(server, retry), answer(server, retry)])) {
    assert.deepEqual(result, winner);
  }

  const wrong = "not-a-curriculum-answer";
  assert.ok(!secondItem.accepted.includes(wrong));
  const conflicting = await Promise.all([
    answer(server, attempt(secondItem, "other-correct")),
    answer(server, attempt(secondItem, "other-wrong", wrong)),
  ]);
  const first = conflicting.filter(result => result.stage === "first" && result.applied);
  assert.equal(first.length, 1);
  const stars = 1 + first[0].starsAwarded;
  const cardsSql = `SELECT sense_id, card_json FROM user_cards WHERE user_id = 1 ORDER BY sense_id`;
  const firstEventsSql = `SELECT event_id, sense_id, card_before_json, card_after_json, rating FROM answer_events
                          WHERE user_id = 1 AND rating IS NOT NULL ORDER BY sense_id`;
  const cards = inspect(data.database, cardsSql);
  const events = inspect(data.database, firstEventsSql);
  assert.equal(cards.length, 2);
  assert.deepEqual(events.map(({ sense_id, card_after_json }) => ({ sense_id, card_json: card_after_json })), cards);
  assert.deepEqual(events.map(({ card_before_json }) => card_before_json), [null, null]);
  assert.equal(events.find(event => event.sense_id === item.senseId)?.event_id, winner.eventId);
  const home = await json(server, "/api/home?user_id=1");
  assert.equal(home.stars, stars);
  assert.deepEqual(await server.stop(), [0, null]);

  // 重复初始化和完整进程重启后，复核账本和数据库中的实际进度。
  initialize(data);
  const restarted = await data.start();
  assert.deepEqual(await answer(restarted, retry), winner);
  assert.deepEqual(await json(restarted, "/api/home?user_id=1"), home);
  assert.deepEqual(inspect(data.database, cardsSql), cards);
  assert.deepEqual(inspect(data.database, firstEventsSql), events);
});

test("HTTP 加练批次的第二条写入失败时，首条事件回滚且可重试", async (t) => {
  const data = await fixture(t);
  initialize(data);
  const db = new DatabaseSync(data.database);
  t.after(() => db.close());
  const { sense_id: senseId } = db.prepare("SELECT sense_id FROM curriculum_senses LIMIT 1").get();
  db.exec(`CREATE TRIGGER fail_stats BEFORE INSERT ON user_stats
           BEGIN SELECT RAISE(ABORT, 'test failure'); END`);
  const server = await data.start();
  const body = { userId: 1, senseId, eventId: "retry-batch", source: "unit", correct: true };
  const failed = await server.request("/api/review", {
    method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
  });
  assert.equal(failed.status, 500);
  await failed.text();
  assert.equal(db.prepare("SELECT count(*) AS n FROM answer_events").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM user_stats").get().n, 0);
  db.exec("DROP TRIGGER fail_stats");

  const review = () => json(server, "/api/review", { method: "POST", body });
  const [a, b] = await Promise.all([review(), review()]);
  assert.deepEqual(a, b);
  assert.equal(a.stars, 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM answer_events").get().n, 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM user_cards").get().n, 0);
});

test("Node HTTP 合成沿用 Azure 请求，文件缓存跨进程复用", async (t) => {
  const data = await fixture(t);
  initialize(data);
  const preload = join(data.directory, "azure-fixture.mjs");
  await writeFile(preload, `
    import assert from "node:assert/strict";
    globalThis.fetch = async (url, init) => {
      assert.equal(url, "https://testregion.tts.speech.microsoft.com/cognitiveservices/v1");
      assert.equal(init.method, "POST");
      assert.equal(init.headers["Ocp-Apim-Subscription-Key"], "fake-azure-key");
      assert.match(init.body, /JennyNeural'>world<\\/voice>/);
      return new Response(new Uint8Array([73, 68, 51, 4]));
    };
  `);
  const server = await data.start({ preload, variables: { AZURE_TTS_KEY: "fake-azure-key", AZURE_TTS_REGION: "testregion" } });
  const readAudio = async (service) => {
    const response = await service.request("/api/tts?term=World");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
    return [...new Uint8Array(await response.arrayBuffer())];
  };
  assert.deepEqual(await readAudio(server), [73, 68, 51, 4]);
  const audio = await readdir(join(data.directory, "audio"));
  assert.equal(audio.length, 1);
  assert.match(audio[0], /^[a-f0-9]{64}\.mp3$/);
  assert.deepEqual(await server.stop(), [0, null]);

  const restarted = await data.start();
  assert.deepEqual(await readAudio(restarted), [73, 68, 51, 4]);
  assert.deepEqual(await json(restarted, "/api/tts?term=another", { status: 502 }), { error: "synthesis_failed" });
});

test("模拟已经应用 0003 的 D1 快照，初始化拒绝重跑且启动保留进度", async (t) => {
  const data = await fixture(t);
  const db = new DatabaseSync(data.database);
  try {
    for (const file of ["0001_init.sql", "0002_mistake_events.sql", "0003_curriculum_daily.sql"]) {
      db.exec(await readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    }
    db.exec(`
      CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      INSERT INTO d1_migrations VALUES (1, '0001_init.sql'), (2, '0002_mistake_events.sql'), (3, '0003_curriculum_daily.sql');
      INSERT INTO user_stats (user_id, stars, streak_days) VALUES (1, 42, 3);
    `);
  } finally {
    db.close();
  }
  const result = data.init();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /已有 SQLite 数据，已拒绝初始化/);
  const server = await data.start();
  const home = await json(server, "/api/home?user_id=1");
  assert.equal(home.stars, 42);
  assert.equal(home.streak_days, 3);
  assert.equal(inspect(data.database, "SELECT COUNT(*) AS n FROM d1_migrations")[0].n, 3);
});
