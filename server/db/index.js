'use strict';
/*
 * 数据库：Node 内置 SQLite（node:sqlite，Node 22.13+ 免参数可用），项目仍然零依赖。
 *   - 文件默认 data/tuntun.db（TUNTUN_DB 可改；测试与进程内 e2e 用 :memory:）
 *   - WAL 模式、外键约束、busy_timeout；按版本号顺序执行迁移（schema_migrations 记录已执行版本）
 *   - tx(fn)：BEGIN IMMEDIATE … COMMIT，出错整体回滚
 *   - backup(dir)：VACUUM INTO 生成一致性快照文件
 */
const fs = require('node:fs');
const path = require('node:path');

let sqlite = null;
function loadSqlite() {
  if (sqlite) return sqlite;
  // node:sqlite 在 Node 22 仍标为实验特性，加载时会打印一条 ExperimentalWarning；只屏蔽这一条
  const orig = process.emitWarning;
  process.emitWarning = function (w, ...rest) {
    const m = typeof w === 'string' ? w : (w && w.message) || '';
    if (/SQLite is an experimental feature/.test(m)) return;
    return orig.call(process, w, ...rest);
  };
  try {
    sqlite = require('node:sqlite');
  } catch (e) {
    throw new Error(`需要 Node.js 22.13 及以上（使用内置 SQLite 存数据），当前版本 ${process.version}。`);
  } finally {
    process.emitWarning = orig;
  }
  return sqlite;
}

const MIGRATIONS = [
  {
    version: 1,
    name: '初始结构：账号、会话、A2A 互助单、消息、账本、担保台、审计、模型调用',
    sql: `
      CREATE TABLE users (
        id            TEXT PRIMARY KEY,
        name          TEXT NOT NULL,
        role          TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin')),
        kind          TEXT NOT NULL DEFAULT 'registered' CHECK (kind IN ('seed', 'registered', 'staff')),
        status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'banned')),
        pass_hash     TEXT NOT NULL,
        profile       TEXT NOT NULL DEFAULT '{}',
        ban_reason    TEXT,
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL,
        last_login_at INTEGER
      );
      CREATE TABLE sessions (
        token_hash   TEXT PRIMARY KEY,
        user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at   INTEGER NOT NULL,
        expires_at   INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        ip           TEXT,
        ua           TEXT
      );
      CREATE INDEX idx_sessions_user ON sessions(user_id);

      CREATE TABLE hub_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE threads (
        id           TEXT PRIMARY KEY,
        requester    TEXT NOT NULL,
        provider     TEXT,
        status       TEXT NOT NULL,
        result       TEXT,
        kind         TEXT,
        title        TEXT,
        fee_cents    INTEGER,
        frozen_cents INTEGER NOT NULL DEFAULT 0 CHECK (frozen_cents >= 0),
        data         TEXT NOT NULL,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      );
      CREATE INDEX idx_threads_status ON threads(status);
      CREATE INDEX idx_threads_requester ON threads(requester);
      CREATE INDEX idx_threads_provider ON threads(provider);
      CREATE TABLE messages (
        id        TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        seq       INTEGER NOT NULL,
        ts        INTEGER NOT NULL,
        type      TEXT NOT NULL,
        from_id   TEXT NOT NULL,
        to_id     TEXT NOT NULL,
        text      TEXT NOT NULL,
        body      TEXT NOT NULL,
        owner_ok  TEXT,
        ai        TEXT
      );
      CREATE INDEX idx_messages_thread ON messages(thread_id, seq);
      CREATE INDEX idx_messages_type ON messages(type);
      CREATE TABLE asks (
        id        TEXT PRIMARY KEY,
        owner     TEXT NOT NULL,
        thread_id TEXT,
        decision  TEXT,
        status    TEXT NOT NULL,
        data      TEXT NOT NULL
      );
      CREATE INDEX idx_asks_owner ON asks(owner, status);
      CREATE TABLE ledger (
        id           TEXT PRIMARY KEY,
        n            INTEGER NOT NULL,
        thread_id    TEXT,
        kind         TEXT NOT NULL CHECK (kind IN ('freeze', 'release', 'refund')),
        from_id      TEXT NOT NULL,
        to_id        TEXT NOT NULL,
        amount_cents INTEGER NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 5000),
        at           INTEGER NOT NULL,
        note         TEXT
      );
      CREATE INDEX idx_ledger_thread ON ledger(thread_id);
      CREATE TABLE balances (owner TEXT PRIMARY KEY, cents INTEGER NOT NULL CHECK (cents >= 0));

      CREATE TABLE escrow_state (
        id         INTEGER PRIMARY KEY CHECK (id = 1),
        snapshot   TEXT NOT NULL,
        version    INTEGER NOT NULL,
        round      TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE audit_log (
        id     INTEGER PRIMARY KEY AUTOINCREMENT,
        at     INTEGER NOT NULL,
        actor  TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT,
        detail TEXT,
        ip     TEXT
      );
      CREATE INDEX idx_audit_at ON audit_log(at);
      CREATE TABLE ai_calls (
        id     INTEGER PRIMARY KEY AUTOINCREMENT,
        at     INTEGER NOT NULL,
        path   TEXT NOT NULL,
        status INTEGER NOT NULL,
        code   TEXT,
        ms     INTEGER NOT NULL,
        actor  TEXT
      );
      CREATE INDEX idx_ai_calls_at ON ai_calls(at);
      CREATE TABLE settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    `
  },
  {
    version: 2,
    name: '同学之间的请求（借 / 送积分、约见面、问位置）：请求表；账本允许同学间划转积分 transfer；消息记下协议版本',
    sql: `
      CREATE TABLE peer_requests (
        id         TEXT PRIMARY KEY,
        from_id    TEXT NOT NULL,
        to_id      TEXT NOT NULL,
        kind       TEXT NOT NULL CHECK (kind IN ('spend', 'meet', 'location')),
        status     TEXT NOT NULL,
        data       TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_peer_from ON peer_requests(from_id);
      CREATE INDEX idx_peer_to ON peer_requests(to_id, status);
      ALTER TABLE messages ADD COLUMN v TEXT;
      CREATE TABLE ledger_v2 (
        id           TEXT PRIMARY KEY,
        n            INTEGER NOT NULL,
        thread_id    TEXT,
        kind         TEXT NOT NULL CHECK (kind IN ('freeze', 'release', 'refund', 'transfer')),
        from_id      TEXT NOT NULL,
        to_id        TEXT NOT NULL,
        amount_cents INTEGER NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 5000),
        at           INTEGER NOT NULL,
        note         TEXT
      );
      INSERT INTO ledger_v2 (id, n, thread_id, kind, from_id, to_id, amount_cents, at, note)
        SELECT id, n, thread_id, kind, from_id, to_id, amount_cents, at, note FROM ledger;
      DROP TABLE ledger;
      ALTER TABLE ledger_v2 RENAME TO ledger;
      CREATE INDEX idx_ledger_thread ON ledger(thread_id);
    `
  },
  {
    version: 3,
    name: '豚豚说的话由模型生成：消息记下来源标记（pending 等模型 / tpl 用了模板及原因 / sim 模拟同学）',
    sql: `
      ALTER TABLE messages ADD COLUMN flags TEXT;
    `
  }
];

function openDb(file = ':memory:', opts = {}) {
  const { DatabaseSync } = loadSqlite();
  const memory = file === ':memory:';
  if (!memory) fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(memory ? ':memory:' : path.resolve(file));
  if (!memory) db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL)');

  const stmts = new Map();
  const prep = (sql) => {
    let s = stmts.get(sql);
    if (!s) { s = db.prepare(sql); stmts.set(sql, s); }
    return s;
  };
  let depth = 0;
  const api = {
    file: memory ? ':memory:' : path.resolve(file),
    raw: db,
    get: (sql, ...p) => prep(sql).get(...p),
    all: (sql, ...p) => prep(sql).all(...p),
    run: (sql, ...p) => prep(sql).run(...p),
    exec: (sql) => db.exec(sql),
    /** 事务：嵌套调用只在最外层提交；出错整体回滚并抛出 */
    tx(fn) {
      if (depth > 0) return fn();
      depth++;
      db.exec('BEGIN IMMEDIATE');
      try {
        const r = fn();
        db.exec('COMMIT');
        return r;
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch { /* 已回滚 */ }
        throw e;
      } finally {
        depth--;
      }
    },
    setting(k, fallback = null) {
      const row = api.get('SELECT v FROM settings WHERE k = ?', k);
      if (!row) return fallback;
      try { return JSON.parse(row.v); } catch { return fallback; }
    },
    setSetting(k, v) {
      api.run('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, JSON.stringify(v));
    },
    tables() {
      return api.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => ({
        name: r.name,
        rows: Number(api.get(`SELECT COUNT(*) AS n FROM "${r.name.replace(/"/g, '')}"`).n)
      }));
    },
    sizeBytes() {
      if (memory) {
        const pc = api.get('PRAGMA page_count'), ps = api.get('PRAGMA page_size');
        return Number(pc.page_count) * Number(ps.page_size);
      }
      let n = 0;
      for (const f of [api.file, api.file + '-wal']) { try { n += fs.statSync(f).size; } catch { /* 无 WAL */ } }
      return n;
    },
    /** 一致性备份：VACUUM INTO 新文件（内存库不支持） */
    backup(dir) {
      if (memory) throw new Error('内存数据库没有可备份的文件');
      fs.mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
      const out = path.join(dir, `tuntun-${stamp}.db`);
      if (fs.existsSync(out)) throw new Error('同一秒内已备份过，请稍后再试');
      db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
      return { file: out, sizeBytes: fs.statSync(out).size };
    },
    migrations: () => api.all('SELECT version, name, at FROM schema_migrations ORDER BY version'),
    close() { try { db.close(); } catch { /* 已关闭 */ } }
  };

  const done = new Set(api.all('SELECT version FROM schema_migrations').map((r) => Number(r.version)));
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    api.tx(() => {
      db.exec(m.sql);
      api.run('INSERT INTO schema_migrations (version, name, at) VALUES (?, ?, ?)', m.version, m.name, (opts.now || Date.now)());
    });
  }
  return api;
}

module.exports = { openDb, MIGRATIONS, loadSqlite };
