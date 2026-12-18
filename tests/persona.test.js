'use strict';
// #16 豚豚性格：3 种性格 × 27 个意图，每句话都要把事实说全，并且「听得出是谁家的豚豚」
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/core/persona.js');

const FACTS = { owner: '小禾', other: '林同学', kind: '带饭', item: '黄焖鸡米饭', from: '一食堂', place: '东区公共取餐点', time: '18:00 前', fee: 4, total: 19, reason: '主人那段时间不方便', round: 2, n: 3, field: '宿舍号' };
const MONEY = /¥|元|人民币|微信支付|收款码|充值|提现|银行卡/;
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

/** 某个意图必须原样出现的事实片段 */
function expected(intent, v) {
  return (P.USES[intent] || []).map((k) => {
    if (k === 'fee') return v.fee + ' 积分';
    if (k === 'total') return v.total + ' 积分';
    if (k === 'round') return '第 ' + v.round + ' 轮';
    if (k === 'n') return v.n + ' 位';
    if (k === 'kind') return null; // 类型会转写成动词（带饭/取快递/代取），由 item 覆盖
    if (k === 'from') return v.from;
    return v[k];
  }).filter(Boolean);
}

test('LIST：恰好 3 种性格，字段齐全，系统提示词讲隐私与积分、不出现真钱字样', () => {
  assert.deepEqual(P.IDS, ['gentle', 'lively', 'calm']);
  assert.deepEqual(P.IDS.map((id) => P.LIST[id].name), ['温柔细心', '元气活泼', '冷静高效']);
  for (const id of P.IDS) {
    const p = P.LIST[id];
    for (const k of ['id', 'name', 'desc', 'sample', 'systemPrompt', 'markers', 'color', 'soft', 'img']) assert.ok(p[k], `${id}.${k} 缺失`);
    assert.match(p.img, /^tt-[a-z]+$/);
    assert.ok(p.markers.rules.length >= 3 && p.markers.summary.length >= 3);
    assert.match(p.systemPrompt, /隐私|宿舍号|手机号/);
    assert.match(p.systemPrompt, /积分/);
    assert.doesNotMatch(p.systemPrompt, MONEY);
    assert.ok(p.sample.length > 8);
  }
});

test('INTENTS：覆盖 CONTRACT 的 27 个意图', () => {
  assert.equal(P.INTENTS.length, 27);
  for (const i of ['card_ready', 'offer', 'ask_accept', 'accept', 'counter', 'agree', 'privacy_refuse', 'privacy_share', 'ask_spend', 'ask_meet', 'ask_location', 'widen', 'matched', 'frozen', 'picked_up', 'delivered', 'received', 'thanks', 'rate_prompt', 'timeout_refund', 'greet', 'ask_publish', 'prefilter_decline', 'decline', 'blocked_rate', 'blocked_sensitive', 'blocked_blacklist']) {
    assert.ok(P.INTENTS.includes(i), i);
  }
});

test('每种性格 × 每个意图 × 每个变体：非空、事实原样出现、积分写成「N 积分」、无乱码与表情', () => {
  let n = 0;
  for (const p of P.IDS) for (const intent of P.INTENTS) {
    const k = P.variants(p, intent);
    assert.ok(k >= 2, `${p}/${intent} 至少 2 种说法（实际 ${k}）`);
    for (let v = 0; v < k; v++) {
      const t = P.say(p, intent, FACTS, v);
      n++;
      assert.ok(t && t.length >= 4, `${p}/${intent}#${v} 为空`);
      assert.doesNotMatch(t, /undefined|NaN|null|\[object/, `${p}/${intent}#${v}: ${t}`);
      assert.doesNotMatch(t, /，，|。。|（）|「」|！！！/, `${p}/${intent}#${v}: ${t}`);
      assert.doesNotMatch(t, MONEY, `${p}/${intent}#${v}: ${t}`);
      assert.doesNotMatch(t, EMOJI, `${p}/${intent}#${v}: ${t}`);
      for (const f of expected(intent, FACTS)) assert.ok(t.includes(f), `${p}/${intent}#${v} 缺「${f}」：${t}`);
      assert.doesNotMatch(t, /\d+积分/, `数字和「积分」之间应有空格：${t}`);
    }
  }
  assert.ok(n >= 27 * 3 * 2);
});

test('缺少变量也能说出完整的话；同样输入输出完全一致（确定性）', () => {
  for (const p of P.IDS) for (const intent of P.INTENTS) {
    const t = P.say(p, intent, {});
    assert.ok(t.length >= 4);
    assert.doesNotMatch(t, /undefined|NaN/);
    assert.equal(P.say(p, intent, FACTS), P.say(p, intent, FACTS));
  }
  assert.equal(P.say('nobody', 'greet', { owner: '小禾' }), P.say('gentle', 'greet', { owner: '小禾' }), '未知性格回落到温柔');
  assert.match(P.say('calm', 'frozen', { total: 3.5 }), /3\.5 积分/);
});

test('同一件事三种说法明显不同，且都包含同样的事实', () => {
  const lines = P.IDS.map((p) => P.say(p, 'matched', P.DEMO, 0));
  assert.equal(new Set(lines).size, 3);
  for (const t of lines) for (const f of ['林同学', '东区公共取餐点', '18:00 前', '3 积分']) assert.ok(t.includes(f), t);
});

test('check()：每种性格自己说的话，被正确识别 ≥ 90%（实际为 100%）', () => {
  const r = P.selfTest();
  assert.ok(r.total >= 600, `样本数 ${r.total}`);
  for (const p of P.IDS) {
    assert.ok(r.per[p].accuracy >= 0.9, `${p} 准确率 ${r.per[p].accuracy}`);
    assert.ok(r.per[p].avgScore >= 0.6, `${p} 平均风格分 ${r.per[p].avgScore}`);
  }
  assert.ok(r.accuracy >= 0.9);
  assert.deepEqual(r.misses, []);
});

test('check()：手写的句子也能分辨，并给出命中的风格标记', () => {
  const g = P.check('林同学愿意帮忙呢，你别着急，18:00 前送到东区公共取餐点，好吗～', 'gentle');
  assert.equal(g.best, 'gentle'); assert.equal(g.ok, true); assert.ok(g.hits.length >= 2);
  const l = P.check('搞定！林同学接单！18:00 前送到！冲！', 'lively');
  assert.equal(l.best, 'lively'); assert.equal(l.ok, true);
  const c = P.check('匹配结果：林同学。时间：18:00 前；地点：东区公共取餐点；费用：3 积分。', 'calm');
  assert.equal(c.best, 'calm'); assert.equal(c.ok, true);
  const wrong = P.check('搞定！冲！', 'calm');
  assert.equal(wrong.ok, false, '活泼的话不该被当成冷静');
  for (const r of [g, l, c]) assert.ok(r.score >= 0 && r.score <= 1);
});

test('forOwner：没有本地设置时用 world.js 里的默认性格', () => {
  assert.equal(P.forOwner('xiaohe'), 'gentle');
  assert.equal(P.forOwner('lin'), 'lively');
  assert.equal(P.forOwner('chen'), 'calm');
  assert.equal(P.forOwner('nobody'), 'gentle');
});
