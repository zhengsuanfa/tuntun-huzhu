'use strict';
/*
 * #15 需求匹配 · 真实模型接入（SAIG）
 *
 *   POST /api/ai/match-reasons
 *     { task: { kind, pickup, dropoff, requester? },
 *       candidates: [{ id, factors: { distance, free, willingness, credit, score }, tags?: [] }] }   // 一轮一次调用，≤24 人
 *     → { reasons: [{ id, text }] }   与 candidates 同序、同 id，每条 ≤32 字
 *
 * 分工：谁被选中、排第几、每轮问几位，全部由 src/core/matching.js（TTMatch）按公开公式算好；模型只把每个人的
 * 分项写成一句自然的理由。校验：条数一致、id 与顺序不变、不认识的 id 拒绝；每条理由里的数字只能来自这一位同学
 * 自己的 factors / tags / 公开楼栋；不得提到其他候选人、不得写元/¥、不得泄露隐私。不合格整批 BAD_OUTPUT，
 * 前端回落到 TTMatch 的模板理由（界面标「规则模板」）。
 * 发给模型的只有公开资料（kit.publicProfile 的 name / building / trait），空闲时段、接单底线、隐私字段都不发。
 *
 * factors 含义（与 pages/matchlab.js 的 aiFactors() 一致）：
 *   distance     宿舍楼 → 取件点直线距离（米，即 rank 结果的 dist.approach）
 *   free         什么时候有空，如「18:00 前有空」「17:15 后有空」（slot.text）
 *   willingness  意愿分项 × 100（0–100）
 *   credit       #14 信用分（0–100，只在互助内使用）
 *   score        综合排序分（0–100，1 位小数）
 */
const KINDS = ['带饭', '快递', '代取', '辅导'];
const MAX_CANDIDATES = 24;
const REASON_MAX = 32;
const MONEY = /[¥￥$]|\d\s*(?:元|块钱?|毛)|人民币|rmb|收款码|充值|提现|转账/i;
// 理由里不该出现任何联系方式/宿舍/课表字眼（kit.leaks 之外再加一道）
const CONTACT = /微信|vx|wx|qq|手机|电话|号码|宿舍号|房间号|门牌|课表|上课|下课/i;
const FREE_RX = /^(?:\d{1,2}:\d{2}\s*[前后]有空)?$/;
const TAG_RX = /^[\u4e00-\u9fa5A-Za-z0-9:：·\s]{1,14}$/;

module.exports = function ({ client, kit, sendJSON }) {
  const { W } = kit;

  const SYS = kit.system('match-reasons', [
    '你是校园互助小程序里的豚豚，正在给主人解释：为什么这一轮先问这几位同学帮忙。排序已经由公开公式算好（距离、空闲时间、意愿、信用），你不能改顺序、不能加人或减人。',
    '只输出一个 JSON 对象：{"reasons": [{"id": "与输入完全相同的 id", "text": "≤28 字的一句自然理由"}]}，reasons 的条数和顺序必须与 candidates 完全一致。',
    '每条理由只写这一位同学自己的情况，不要提到其他同学；用口语，比如「离北门驿站 495 米，现在就有空，信用 94」。',
    'factors 含义：distance=宿舍楼到取件点的米数；free=什么时候有空；willingness=接单意愿分（0–100）；credit=信用分（0–100，只在互助内使用）；score=综合排序分（0–100）。tags 是现成的特点短语。',
    '出现的每个数字都必须原样来自这一位同学自己的 factors、tags 或楼栋；不要换算、不要估算步行时间、不要写别人的数字。'
  ].concat(kit.RED_LINES));

  // 超长时在分隔符处截断（不切半个词）；截不出就返回空串
  function fit(s, max) {
    s = kit.oneLine(s).replace(/[。！]+$/, '');
    if (s.length <= max) return s;
    const head = s.slice(0, max);
    const i = Math.max(head.lastIndexOf('，'), head.lastIndexOf('；'), head.lastIndexOf('、'), head.lastIndexOf('·'), head.lastIndexOf(','));
    return i >= max * 0.5 ? head.slice(0, i).trim() : '';
  }

  function num(v, a, b, name) {
    const n = Number(v);
    if (v === null || v === '' || !Number.isFinite(n) || n < a || n > b) throw kit.bad(`factors.${name} 需为 ${a}–${b} 的数字。`);
    return n;
  }
  function readTask(t) {
    if (!t || typeof t !== 'object') throw kit.bad('缺少需求 task。');
    if (KINDS.indexOf(t.kind) < 0) throw kit.bad('task.kind 只能是 带饭/快递/代取/辅导。');
    if (!W.PLACES[t.pickup] || !W.PLACES[t.dropoff]) throw kit.bad('task.pickup / task.dropoff 必须是校园地点 id。');
    if (t.requester != null && !W.get(t.requester)) throw kit.bad('task.requester 不是已知的同学。');
    return { kind: t.kind, pickup: t.pickup, dropoff: t.dropoff, requester: t.requester || null };
  }
  function readCandidates(list, task) {
    if (!Array.isArray(list) || !list.length) throw kit.bad('candidates 不能为空。');
    if (list.length > MAX_CANDIDATES) throw kit.bad(`每次最多 ${MAX_CANDIDATES} 位候选人（一轮一次调用）。`);
    const seen = {};
    return list.map((c, i) => {
      const id = kit.str(c && c.id);
      if (!W.get(id)) throw kit.bad(`第 ${i + 1} 位候选人 id 不是已知的同学。`);
      if (seen[id]) throw kit.bad('候选人 id 重复：' + id);
      if (task.requester && id === task.requester) throw kit.bad('候选人不能是发起人自己。');
      seen[id] = 1;
      const f = c.factors;
      if (!f || typeof f !== 'object') throw kit.bad(`第 ${i + 1} 位候选人缺少 factors。`);
      const free = kit.oneLine(f.free);
      if (!FREE_RX.test(free)) throw kit.bad('factors.free 格式应为「HH:MM 前/后有空」。');
      const score = Math.round(num(f.score, 0, 100, 'score') * 10) / 10;
      const factors = {
        distance: Math.round(num(f.distance, 0, 5000, 'distance')),
        free,
        willingness: Math.round(num(f.willingness, 0, 100, 'willingness')),
        credit: Math.round(num(f.credit, 0, 100, 'credit')),
        score
      };
      const tags = (Array.isArray(c.tags) ? c.tags : []).map((t) => kit.oneLine(t)).filter((t) => TAG_RX.test(t)).slice(0, 6);
      const p = kit.publicProfile(id); // 只取公开字段
      return { id, name: p.name, building: p.building, trait: p.trait, factors, tags };
    });
  }
  function allowedFor(c) {
    const f = c.factors;
    return [f.distance, f.free, f.willingness, f.credit, f.score, Math.round(f.score), c.building, c.tags.join(' ')].join(' ');
  }

  function normalize(raw, cands) {
    const arr = raw && raw.reasons;
    if (!Array.isArray(arr) || arr.length !== cands.length) throw kit.badOutput('理由条数与候选人不一致。');
    const byId = {};
    cands.forEach((c) => { byId[c.id] = c; });
    return arr.map((x, i) => {
      const id = kit.str(x && x.id);
      if (!byId[id]) throw kit.badOutput('模型写了不在名单里的同学。');
      if (id !== cands[i].id) throw kit.badOutput('模型改变了候选人的顺序。');
      const text = fit(x.text, REASON_MAX);
      if (!text) throw kit.badOutput('理由为空或过长。');
      if (!kit.numbersSubset(text, allowedFor(cands[i]))) throw kit.badOutput('理由里出现了不属于这位同学的数字。');
      if (cands.some((o) => o.id !== id && text.indexOf(o.name) >= 0)) throw kit.badOutput('理由提到了其他候选人。');
      if (MONEY.test(text)) throw kit.badOutput('理由写了真实货币。');
      if (CONTACT.test(text) || kit.leaks(text).length) throw kit.badOutput('理由含隐私信息。');
      return { id, text: kit.safeText(text, null, { max: REASON_MAX }) };
    });
  }

  async function matchReasons({ res, body, signal }) {
    const task = readTask(body.task);
    const cands = readCandidates(body.candidates, task);
    const payload = {
      task: { kind: task.kind, pickup: W.PLACES[task.pickup].name, dropoff: W.PLACES[task.dropoff].name },
      candidates: cands
    };
    const out = await client.chatJSON({
      system: SYS,
      messages: [{ role: 'user', content: '这一轮要问的同学（已按公开公式排好序，JSON）：\n' + JSON.stringify(payload) }],
      temperature: 0.4, maxTokens: Math.min(2400, 160 + cands.length * 90), signal,
      validate: (raw) => normalize(raw, cands)
    });
    sendJSON(res, 200, { ok: true, reasons: out.data, ...kit.meta(out) });
  }

  return { '/api/ai/match-reasons': { POST: matchReasons } };
};
