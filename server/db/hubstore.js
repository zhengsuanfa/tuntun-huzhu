'use strict';
/*
 * A2A 引擎状态 ⇄ 数据库（写穿式持久化）。
 * 引擎仍在内存里跑（src/core/a2a.js，与浏览器同一份代码），每次状态变化后由总线调用 save()：
 *   - 互助单 threads、消息 messages、待主人决定 asks：按内容比对，只写有变化的行（豚豚说人话改写 text 也会更新）
 *   - 账本 ledger：只追加；余额 balances：只写变化的
 *   - 同学之间的请求 peer_requests（借 / 送积分、约见面、问位置）：整条记录连同消息存 JSON，按内容比对
 *   - 计数器、调度队列、主人设置等放 hub_meta.state（JSON）
 * 全部在一个事务里，写入失败整体回滚。启动时 load() 从这些表重建引擎状态（重启不丢单、不丢账）。
 */
const seqOf = (id) => Number(String(id).replace(/^\D+/, '')) || 0;
// 消息的来源标记：pending（等模型生成）、tpl（用了模板，值是原因）、sim（模拟同学）
const FLAGS = ['pending', 'tpl', 'sim'];
function flagsOf(m) {
  const f = {};
  for (const k of FLAGS) if (m[k]) f[k] = m[k];
  return Object.keys(f).length ? JSON.stringify(f) : null;
}

function createHubStore(db) {
  const cache = { meta: '', threads: new Map(), msgs: new Map(), asks: new Map(), reqs: new Map(), bal: new Map(), ledgerN: 0 };

  function metaOf(s) {
    return JSON.stringify({
      v: s.v, seed: s.seed, rev: s.rev, seq: s.seq, tseq: s.tseq, aseq: s.aseq, lseq: s.lseq,
      order: s.order, queue: s.queue, escrow: s.escrow, desk: s.desk || 0, rseq: s.rseq || 0, rorder: s.rorder || [],
      rules: s.rules, policy: s.policy, persona: s.persona, live: s.live, banned: s.banned || {},
      clock: s.clock || 0, hold: s.hold || {}
    });
  }

  /** 写入失败（事务已回滚）时缓存可能已记了没落库的行：清空缓存，下次整体重写（全部是 upsert，账本从库里实际条数续写） */
  function resetCache() {
    cache.meta = '';
    cache.threads.clear(); cache.msgs.clear(); cache.asks.clear(); cache.reqs.clear(); cache.bal.clear();
    cache.ledgerN = Number(db.get('SELECT COUNT(*) AS n FROM ledger').n);
  }

  function save(s, now = Date.now()) {
    try {
      return saveTx(s, now);
    } catch (e) {
      resetCache();
      throw e;
    }
  }

  function saveTx(s, now) {
    let writes = 0;
    db.tx(() => {
      const meta = metaOf(s);
      if (meta !== cache.meta) {
        db.run('INSERT INTO hub_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', 'state', meta);
        cache.meta = meta;
        writes++;
      }
      for (const id of s.order) {
        const th = s.threads[id];
        if (!th) continue;
        const { log, ...rest } = th;
        const data = JSON.stringify(rest);
        if (cache.threads.get(id) !== data) {
          const t = th.task || {};
          db.run(
            `INSERT INTO threads (id, requester, provider, status, result, kind, title, fee_cents, frozen_cents, data, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, status = excluded.status, result = excluded.result,
               fee_cents = excluded.fee_cents, frozen_cents = excluded.frozen_cents, data = excluded.data, updated_at = excluded.updated_at`,
            id, th.requester, th.provider || null, th.status, th.result || null, t.kind || null, t.title || t.item || null,
            Math.round(Number((th.terms && th.terms.fee) || t.fee || 0) * 100), Math.max(0, Number(th.frozen) || 0), data, th.createdAt || now, now
          );
          cache.threads.set(id, data);
          writes++;
        }
        for (const m of log || []) {
          const flags = flagsOf(m);
          const key = m.text + '\u0000' + (m.ai ? JSON.stringify(m.ai) : '') + '\u0000' + (flags || '');
          if (cache.msgs.get(m.id) === key) continue;
          db.run(
            `INSERT INTO messages (id, thread_id, seq, ts, type, from_id, to_id, text, body, owner_ok, ai, v, flags)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET text = excluded.text, ai = excluded.ai, flags = excluded.flags`,
            m.id, m.thread, seqOf(m.id), m.ts, m.type, m.from, m.to, m.text || '', JSON.stringify(m.body || {}),
            m.owner_ok ? JSON.stringify(m.owner_ok) : null, m.ai ? JSON.stringify(m.ai) : null, m.v || null, flags
          );
          cache.msgs.set(m.id, key);
          writes++;
        }
      }
      for (const id of s.rorder || []) {
        const r = s.reqs[id];
        if (!r) continue;
        const data = JSON.stringify(r);
        if (cache.reqs.get(id) === data) continue;
        db.run(
          `INSERT INTO peer_requests (id, from_id, to_id, kind, status, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET status = excluded.status, data = excluded.data, updated_at = excluded.updated_at`,
          id, r.from, r.to, r.kind, r.status, data, r.createdAt || now, now
        );
        cache.reqs.set(id, data);
        writes++;
      }
      for (const k of Object.keys(s.asks)) {
        const a = s.asks[k];
        const data = JSON.stringify(a);
        if (cache.asks.get(k) === data) continue;
        db.run(
          `INSERT INTO asks (id, owner, thread_id, decision, status, data) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET status = excluded.status, data = excluded.data`,
          a.id, a.owner, a.tid || null, a.decision || null, a.status, data
        );
        cache.asks.set(k, data);
        writes++;
      }
      for (let i = cache.ledgerN; i < s.ledger.length; i++) {
        const e = s.ledger[i];
        db.run('INSERT INTO ledger (id, n, thread_id, kind, from_id, to_id, amount_cents, at, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          e.id, i + 1, e.tid || null, e.kind, e.from, e.to, e.amount, e.at, e.note || null);
        writes++;
      }
      cache.ledgerN = s.ledger.length;
      for (const k of Object.keys(s.bal)) {
        if (cache.bal.get(k) === s.bal[k]) continue;
        db.run('INSERT INTO balances (owner, cents) VALUES (?, ?) ON CONFLICT(owner) DO UPDATE SET cents = excluded.cents', k, s.bal[k]);
        cache.bal.set(k, s.bal[k]);
        writes++;
      }
    });
    return writes;
  }

  /** 从数据库重建引擎状态；库里还没有时返回 null */
  function load() {
    const row = db.get('SELECT v FROM hub_meta WHERE k = ?', 'state');
    if (!row) return null;
    const m = JSON.parse(row.v);
    const threads = {};
    for (const r of db.all('SELECT id, data FROM threads')) {
      threads[r.id] = Object.assign(JSON.parse(r.data), { log: [] });
      cache.threads.set(r.id, r.data);
    }
    for (const r of db.all('SELECT * FROM messages ORDER BY seq')) {
      const msg = { v: r.v || 'tuntun-a2a/1.0', id: r.id, thread: r.thread_id, ts: Number(r.ts), from: r.from_id, to: r.to_id, type: r.type, body: JSON.parse(r.body), owner_ok: r.owner_ok ? JSON.parse(r.owner_ok) : null, text: r.text };
      if (r.ai) msg.ai = JSON.parse(r.ai);
      if (r.flags) Object.assign(msg, JSON.parse(r.flags));
      if (threads[r.thread_id]) threads[r.thread_id].log.push(msg);
      cache.msgs.set(r.id, msg.text + '\u0000' + (msg.ai ? JSON.stringify(msg.ai) : '') + '\u0000' + (r.flags || ''));
    }
    const reqs = {};
    for (const r of db.all('SELECT id, data FROM peer_requests')) { reqs[r.id] = JSON.parse(r.data); cache.reqs.set(r.id, r.data); }
    const asks = {};
    for (const r of db.all('SELECT id, data FROM asks')) { asks[r.id] = JSON.parse(r.data); cache.asks.set(r.id, r.data); }
    const ledger = db.all('SELECT * FROM ledger ORDER BY n').map((r) => ({ id: r.id, tid: r.thread_id, kind: r.kind, from: r.from_id, to: r.to_id, amount: Number(r.amount_cents), at: Number(r.at), note: r.note || '' }));
    cache.ledgerN = ledger.length;
    const bal = {};
    for (const r of db.all('SELECT owner, cents FROM balances')) { bal[r.owner] = Number(r.cents); cache.bal.set(r.owner, bal[r.owner]); }
    const s = {
      v: m.v, seed: m.seed, rev: m.rev, seq: m.seq, tseq: m.tseq, aseq: m.aseq, lseq: m.lseq,
      threads, order: (m.order || []).filter((id) => threads[id]), asks, queue: m.queue || [], bal, escrow: m.escrow || 0, desk: m.desk || 0, ledger,
      rules: m.rules || {}, policy: m.policy || {}, persona: m.persona || {}, live: m.live || [], banned: m.banned || {},
      reqs, rorder: (m.rorder || []).filter((id) => reqs[id]), rseq: m.rseq || 0
    };
    if (m.clock) s.clock = m.clock;
    if (m.hold && Object.keys(m.hold).length) s.hold = m.hold;
    cache.meta = metaOf(s);
    return s;
  }

  /** 清空 A2A 数据（演示重置）；账号、担保台、审计不受影响 */
  function clear() {
    db.tx(() => {
      for (const t of ['messages', 'threads', 'asks', 'peer_requests', 'ledger', 'balances', 'hub_meta']) db.run(`DELETE FROM ${t}`);
    });
    cache.meta = '';
    cache.threads.clear(); cache.msgs.clear(); cache.asks.clear(); cache.reqs.clear(); cache.bal.clear();
    cache.ledgerN = 0;
  }

  return { save, load, clear };
}

module.exports = { createHubStore };
