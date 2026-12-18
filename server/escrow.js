'use strict';
/*
 * #13 担保结算台（服务端版）：与浏览器单机版同一份业务核心 src/core/escrow.js。
 *   - 快照存在数据库 escrow_state（一行），每次动账：读最新快照 → Escrow.apply（含过期自动结算、幂等请求号、账本自检）→ 事务写回
 *   - 身份由服务端决定：已登录用自己的账号（小禾 = 委托人、阿川 = 跑腿人、管理员 = 人工复核员）；
 *     演示模式下未登录时，沿用页面上的「模拟身份」切换（只能是 小禾 / 阿川 / 复核员）
 *   - 版本号 version 变化时总线会通知在线页面重新拉取
 */
const E = require('../src/core/escrow.js');

function createEscrowService({ db, now = Date.now, onChange = () => {} }) {
  let snap = null;

  function persist(s) {
    db.run(
      `INSERT INTO escrow_state (id, snapshot, version, round, updated_at) VALUES (1, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET snapshot = excluded.snapshot, version = excluded.version, round = excluded.round, updated_at = excluded.updated_at`,
      JSON.stringify(s), s.version, String(s.round || ''), now()
    );
  }
  function load() {
    const row = db.get('SELECT snapshot FROM escrow_state WHERE id = 1');
    if (row) {
      const s = JSON.parse(row.snapshot);
      const v = E.validateSnapshot(s);
      if (!v.ok) throw new Error('担保台快照校验失败：' + v.error);
      snap = s;
    } else {
      snap = E.createSnapshot(now());
      persist(snap);
    }
    return snap;
  }
  load();

  /** 一次动账（事务内读最新、apply、写回）。actor 已由调用方按会话决定 */
  function transact(cmd) {
    return db.tx(() => {
      const row = db.get('SELECT snapshot FROM escrow_state WHERE id = 1');
      const cur = row ? JSON.parse(row.snapshot) : snap;
      let res;
      try {
        res = E.apply(cur, cmd, now());
      } catch (e) {
        return { ok: false, error: { code: 'INTEGRITY', message: e.message }, snapshot: cur };
      }
      if (res.changed) persist(res.snapshot);
      const moved = !snap || snap.version !== res.snapshot.version;
      snap = res.snapshot;
      if (moved) setImmediate(() => onChange(snap));
      return res;
    });
  }

  function reset() {
    const prev = snap;
    snap = E.createSnapshot(now(), { roundNo: prev ? prev.roundNo + 1 : 1 });
    persist(snap);
    setImmediate(() => onChange(snap));
    return snap;
  }

  /** 后台用：订单概况与对账结果 */
  function summary() {
    const s = snap;
    const orders = E.listOrders ? E.listOrders(s) : [];
    const rec = E.reconcile(s);
    const by = {};
    orders.forEach((o) => { by[o.status] = (by[o.status] || 0) + 1; });
    return {
      round: s.round, version: s.version, accounts: s.accounts, limits: s.limits,
      orders: orders.length, byStatus: by,
      disputes: orders.filter((o) => o.status === 'disputed').map((o) => ({ id: o.id, title: o.title, amount: o.amount, dispute: o.dispute, createdAt: o.createdAt })),
      reconcile: { ok: rec.ok, issues: (rec.issues || []).slice(0, 5) }
    };
  }

  return {
    get snapshot() { return snap; },
    transact, reset, summary, tick: () => transact({ type: 'tick' })
  };
}

module.exports = { createEscrowService };
