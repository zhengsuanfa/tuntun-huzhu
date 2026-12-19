'use strict';
/*
 * #13 担保结算台（服务端版）：与浏览器单机版同一份业务核心 src/core/escrow.js，记在同一本真实账本上。
 *   - 余额就是同学在互助平台上的真实虚拟积分（A2A 引擎 bal），不再另设模拟账户：
 *     每次动账先把真实余额与全校总账填进快照（Escrow.withBook），apply 算好流水后整批记进真实账本（hub.deskPost），
 *     担保台快照、真实余额、账本流水在同一个数据库事务里写入，任何一步失败整体回滚。
 *   - 谁都可以下单（委托人），别的同学都能接单（跑腿人），人工复核员 = 平台管理员账号。身份由服务端按会话决定（server/app.js）。
 *   - 版本号变化（或真实账本有新流水）时总线通知在线页面重新拉取。
 */
const E = require('../src/core/escrow.js');

function createEscrowService({ db, hub = () => null, now = Date.now, onChange = () => {}, log = () => {} }) {
  let snap = null;

  function core() { const b = hub(); return b && b.core ? b : null; }
  function persist(s) {
    db.run(
      `INSERT INTO escrow_state (id, snapshot, version, round, updated_at) VALUES (1, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET snapshot = excluded.snapshot, version = excluded.version, round = excluded.round, updated_at = excluded.updated_at`,
      JSON.stringify(s), s.version, String(s.round || ''), now()
    );
  }
  /** 填入真实余额与全校总账（不改版本号）；没有总线（单元测试）时原样返回 */
  function booked(s) {
    const b = core();
    if (!b) return s;
    const k = b.core.deskBook();
    return E.withBook(s, k.accounts, k.book);
  }
  function fresh(roundNo) {
    const b = core();
    const k = b ? b.core.deskBook() : null;
    return E.createSnapshot(now(), { roundNo, accounts: k ? k.accounts : {}, book: k ? k.book : undefined });
  }
  function load() {
    const row = db.get('SELECT snapshot FROM escrow_state WHERE id = 1');
    if (row) {
      const s = JSON.parse(row.snapshot);
      if (s && s.schemaVersion !== E.SCHEMA_VERSION) {
        // 旧版担保台是两个模拟账户的独立沙盒，和真实账本对不上：开新一轮
        log(`[escrow] 旧版担保台数据（schema ${s.schemaVersion}）不接真实账本，已开新一轮`);
        snap = fresh((s.roundNo || 0) + 1);
        persist(snap);
        return snap;
      }
      const v = E.validateSnapshot(s);
      if (!v.ok) throw new Error('担保台快照校验失败：' + v.error);
      snap = s;
    } else {
      snap = fresh(1);
      persist(snap);
    }
    return snap;
  }
  load();

  /** 启动或重置之后核对一次：担保台各单冻结合计必须等于真实账本里的担保台冻结额 */
  let checked = false;
  function crossCheck() {
    const b = core();
    if (!b || checked) return;
    checked = true;
    const held = snap.orderIds.reduce((n, id) => n + snap.orders[id].frozen, 0);
    const desk = b.core.deskBook().desk;
    if (held === desk) return;
    log(`[escrow] 担保台冻结 ${held} 与真实账本 ${desk} 不一致，开新一轮担保台`);
    if (desk === 0) { snap = fresh(snap.roundNo + 1); persist(snap); }
  }

  /** 一次动账（事务内读最新、填真实余额、apply、记真实账本、写回）。actor 已由调用方按会话决定 */
  function transact(cmd) {
    crossCheck();
    const b = core();
    const r = db.tx(() => {
      const row = db.get('SELECT snapshot FROM escrow_state WHERE id = 1');
      const cur = booked(row ? JSON.parse(row.snapshot) : snap);
      let res;
      try {
        res = E.apply(cur, cmd, now());
      } catch (e) {
        return { ok: false, error: { code: 'INTEGRITY', message: e.message }, snapshot: cur };
      }
      if (res.changed) {
        persist(res.snapshot);
        const txs = res.snapshot.tx.slice(cur.tx.length);
        if (b && txs.length) {
          const p = b.core.deskPost(txs, now());
          if (!p.ok) throw new Error('真实账本拒绝了这笔担保台动账：' + p.error);
          b.saveNow();
        }
      }
      return res;
    });
    if (r.snapshot && r.snapshot !== snap && (r.changed || !snap)) {
      const moved = !snap || snap.version !== r.snapshot.version || snap.round !== r.snapshot.round;
      snap = r.snapshot;
      if (moved) setImmediate(() => onChange(snap));
    }
    return Object.assign({}, r, { snapshot: booked(snap) });
  }

  /**
   * 重置担保台：opts.fresh = 真实账本刚整体重置（余额都回到开户额），直接开新一轮；
   * 否则把进行中各单的冻结原路退回委托人（记进真实账本），再开新一轮。
   */
  function reset(opts = {}) {
    const b = core();
    db.tx(() => {
      if (b && !opts.fresh) {
        const refunds = [];
        snap.orderIds.forEach((id) => {
          const o = snap.orders[id];
          if (o.frozen > 0) refunds.push({ kind: 'refund', orderId: o.id, amount: o.frozen, to: { account: o.client }, reason: '担保台重置，冻结原路退回委托人', at: now() });
        });
        if (refunds.length) {
          const p = b.core.deskPost(refunds, now());
          if (!p.ok) throw new Error('重置时退回冻结失败：' + p.error);
          b.saveNow();
        }
      }
      snap = fresh(snap ? snap.roundNo + 1 : 1);
      persist(snap);
    });
    checked = true;
    setImmediate(() => onChange(snap));
    return snap;
  }

  /** 后台用：订单概况与对账结果 */
  function summary() {
    const s = booked(snap);
    const orders = E.listOrders(s);
    const rec = E.reconcile(s);
    const by = {};
    orders.forEach((o) => { by[o.status] = (by[o.status] || 0) + 1; });
    return {
      round: s.round, version: s.version, limits: s.limits, totals: rec.totals,
      orders: orders.length, byStatus: by,
      disputes: orders.filter((o) => o.status === 'disputed').map((o) => ({ id: o.id, title: o.title, amount: o.amount, client: o.client, runner: o.runner, dispute: o.dispute, createdAt: o.createdAt })),
      reconcile: { ok: rec.ok, issues: (rec.issues || []).slice(0, 5) }
    };
  }

  return {
    get snapshot() { return snap; },
    /** 给页面的快照：带最新真实余额 */
    view: () => { crossCheck(); return booked(snap); },
    transact, reset, summary, tick: () => transact({ type: 'tick' })
  };
}

module.exports = { createEscrowService };
