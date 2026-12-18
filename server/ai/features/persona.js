'use strict';
/*
 * #16 豚豚性格与「豚豚日记」· 真实模型接入（SAIG，OpenAI 兼容）
 *
 *   POST /api/ai/diary        { messages, viewer, persona, tz? }
 *        → { ok, diary:{title, mood, paragraphs[], highlights[]}, verify:{passed,total}, style:{ok,score,best}, attempts, source, model, requestId }
 *   POST /api/ai/persona-say  { persona, intent, vars }
 *        → { ok, text, check:{ok,score,best,hits,flags}, template, attempts, first, source, model, requestId }
 *
 * 分工：模型只负责「按性格说人话」；事实全部由代码给出、由代码判。
 *  - 日记：服务端用 TTDiary.fromThread 重算模板日记，提示词里只放代码算出的事实、时间线和「必须写到」清单
 *    （TTDiary.requirements，与 verify 同一套规则），不放原始消息、不放任何同学的隐私字段；原始消息只留在服务端做核对。
 *  - 模型输出的校验链（任一不过即 BAD_OUTPUT）：
 *      排版归一 TTPersona.norm → 形状（标题/心情/段数/关键句/长度）→ 无货币、无表情、kit.leaks 为空、kit.safeText 不改动
 *      → kit.numbersSubset（只许用提示词里出现过的数字）→ TTDiary.verify 20 项全过 → TTDiary.claims（费用/冻结/放款/
 *      代垫/接单人/星级/轮次声明）→ TTDiary.unmet 为空（清单逐条命中）→ TTPersona.check(全文, persona).ok
 *  - 一句话：USES 里的事实原样出现 → numbersSubset(vars) → 无货币/隐私/表情 → TTPersona.check(text, persona).ok 且 best === persona。
 *  - 不通过时带着失败原因自动重写 1 次（第 2 次提示词更严格，并附模板底稿）；仍不通过 → 502 BAD_OUTPUT，前端保留模板版本。
 */
const P = require('../../../src/core/persona.js');
const D = require('../../../src/core/diary.js');
const { isConfigured } = require('../../saig/config');

const LIM = { msgs: 300, title: 24, mood: 6, paraMin: 2, paraMax: 5, para: 360, hlMin: 2, hlMax: 4, hl: 40, say: 90, varStr: 60 };
// 真实货币 / 支付字样（「元气」是性格名里的词，不算货币）
const MONEY = /[¥￥$]|人民币|RMB|块钱|元(?!气)|\d\s*块|收款码|转账|充值|提现|银行卡|微信支付|支付宝/i;
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{2B55}]/u;
const VAR_KEYS = ['owner', 'other', 'kind', 'item', 'from', 'place', 'time', 'fee', 'total', 'round', 'n', 'reason', 'field'];
const NUM_KEYS = { fee: 1, total: 1, round: 1, n: 1 };
const VAR_LABEL = { owner: '主人', other: '对方', kind: '类型', item: '物品', from: '取件点', place: '地点', time: '时间', fee: '跑腿费', total: '冻结总额', round: '轮次', n: '人数', reason: '原因', field: '被问的信息' };

// 每种性格写长文（日记）时要逐条遵守的口吻要求：与 TTPersona.check 的风格标记一一对应
const DIARY_STYLE = {
  gentle: [
    '句尾多用「呀」「呢」「哦」或「～」，至少写一处关心主人的话（如「别担心」「放心」「辛苦啦」）。',
    '全文不出现「！」，不用编号，也不要写「时间：」「地点：」「费用：」这类「字段：值」。',
    '不用「冲」「搞定」「稳了」「好嘞」「收工」这类活泼口头禅。'
  ],
  lively: [
    '用「！」断句，句子短（每句尽量不超过 14 个字），至少用一次「冲」「搞定」「稳了」「好嘞」「收工」之类的口头禅。',
    '全文不出现「～」「呀」「呢」，不用编号，也不要写「时间：」「地点：」这类「字段：值」。'
  ],
  calm: [
    '全文不出现任何语气词和感叹号（呀、呢、啦、哦、嘛、吧、～、！、嘿、耶、哈），不寒暄、不安慰。',
    '用「字段：值」和「1）2）」编号把事实写清楚（例如「结果：」「原因：」「协商：」「履约：」「评价：」），每句以句号结尾。'
  ]
};

function dropEmpty(o) { Object.keys(o).forEach((k) => { if (o[k] == null || o[k] === '') delete o[k]; }); return o; }
function stripListNo(t) { return String(t).replace(/(^|[：；。\s])\d{1,2}）/g, '$1'); }
function uniq(a) { return Array.from(new Set(a)); }

module.exports = function ({ client, config, kit, sendJSON }) {
  const { AIError } = kit;
  const fail = (msg, fails) => new AIError('BAD_OUTPUT', msg, { detail: kit.cap(fails.join('；'), 600) || null });
  function ensureConfigured() {
    if (config && !isConfigured(config)) throw new AIError('NOT_CONFIGURED');
  }
  // 发给模型前，把每个字符串再按「全体同学」的隐私秘密打一遍码（正常数据里本来就没有隐私字段，这是兜底）
  function scrubDeep(v) {
    if (typeof v === 'string') { let t = v; for (const c of kit.W.CLASSMATES) t = kit.Priv.scrubFor(c.id, t); return t; }
    if (Array.isArray(v)) return v.map(scrubDeep);
    if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = scrubDeep(v[k]); return o; }
    return v;
  }
  // 公共红线：货币、表情、隐私、打码、数字
  function redLines(texts, allowed, fails) {
    const text = texts.join('\n');
    if (MONEY.test(text)) fails.push('出现了真实货币或支付字样（只能写「N 积分」）');
    if (EMOJI.test(text)) fails.push('出现了表情符号');
    const lk = kit.leaks(text);
    if (lk.length) fails.push('泄露了隐私字段：' + lk.join('、'));
    else if (texts.some((t) => kit.safeText(t, null, { max: 4000 }) !== t)) fails.push('含有需要打码或改写的内容');
    const body = stripListNo(text);
    if (!kit.numbersSubset(body, allowed)) {
      const ok = new Set(kit.numbers(allowed));
      fails.push('出现了材料里没有的数字：' + uniq(kit.numbers(body).filter((n) => !ok.has(n))).join('、'));
    }
  }

  /* ======================= 豚豚日记 ======================= */
  function diarySystem(persona) {
    const meta = P.LIST[persona];
    return kit.system('persona-diary', [
      '你是校园互助小程序「豚豚互助」里的豚豚，替主人把一张互助单的协商过程写成「豚豚日记」。读者是你的主人：' + (persona === 'calm' ? '称呼主人为「主人」' : '称呼主人为「你」') + '，称呼自己为「我」。',
      `你的性格：${meta.name}。${P.STYLE[persona]}`,
      '写长文时的口吻要求（逐条遵守）：'
    ].concat(DIARY_STYLE[persona].map((s, i) => `${i + 1}. ${s}`), [
      '事实要求（代码会逐条核对，不符合就作废）：',
      '1. 只写材料里的事实：数字、时间（HH:MM）、人名、地点只能用材料里出现过的；不要自己计算时长、差额、合计，不要写材料外的任何数字。',
      '2. 「必须写到」里的每一条都要写进正文；「同一段要有」里的词必须出现在同一个段落；「原话」一字不改地引用（可以加「」）。',
      '3. 每一轮都要写成「第 N 轮」；金额写成「N 积分」；评价写成「N 星」；日期只写「X月X日」，不要写星期几。',
      '4. 按时间顺序写：开场（需求、主人是否同意发布）→ 每一轮找人（谁接单、谁婉拒及原话）→ 协商（隐私问答、还价、主人的每次决定、最终约定）→ 履约结算 → 互评。',
      '5. 不要出现「元」「块」「¥」，不提收款码、转账、充值、提现；不写任何人的手机号、宿舍号、课表、微信号、实时位置。不用表情符号，不用 Markdown。',
      '只输出一个 JSON 对象，不要输出其他文字：',
      '{"title":"不超过 20 字的标题","mood":"不超过 4 个字的心情","paragraphs":["正文 3–4 段，每段不超过 300 字"],"highlights":["给分享图的 3–4 条关键句，每条不超过 30 字"]}'
    ], kit.RED_LINES));
  }

  function diaryPayload(t, req) {
    const f = t.facts || {};
    const facts = {
      对方: f.counterpart || '（尚无）', 事项: f.kind, 物品: f.item, 取件点: f.pickup, 交接地点: f.place, 时间: f.time,
      跑腿费: f.fee == null ? null : P.fmt(f.fee) + ' 积分',
      [f.kind === '带饭' ? '代垫餐费' : '代垫物品费']: f.budget ? P.fmt(f.budget) + ' 积分' : null,
      冻结: f.frozen == null ? null : P.fmt(f.frozen) + ' 积分',
      成交轮次: f.rounds ? '第 ' + f.rounds + ' 轮' : null,
      共问了: f.asked ? f.asked + ' 位' : null,
      结果: f.outcomeText,
      结算: f.amount == null ? null : P.fmt(f.amount) + ' 积分'
    };
    dropEmpty(facts);
    return {
      性格: P.LIST[t.persona].name, 性格id: t.persona,
      主人: t.viewerName, 主人的角色: t.role === 'requester' ? '发需求的一方' : t.role === 'provider' ? '接单的一方' : '被邀请的同学',
      日期: String(t.dateText || '').replace(/\s*周.$/, ''),   // 不带星期几：星期 + 时刻会被隐私检测当成课表线索
      最初的任务卡: dropEmpty({ 事项: req.task.kind, 物品: req.task.item, 取件点: req.task.pickup, 交接地点: req.task.place, 时间: req.task.time, 跑腿费: req.task.fee, 代垫: req.task.budget }),
      最终事实: facts,
      每轮邀请: req.invites.map((r) => dropEmpty({ 轮次: r.round, 范围: r.radius, 邀请: r.picks.map((x) => (x.why ? x.who + '（' + x.why + '）' : x.who)) })),
      时间线: (t.timeline || []).map((x) => x.time + ' ' + x.label),
      参与同学: req.participants,
      出现过的地点: req.places,
      必须写到: req.items.map((it) => ({ 要点: it.hint, 同一段要有: it.groups.map((g) => g.join(' 或 ')) }))
    };
  }

  function checkDiary(out, cx) {
    const fails = [];
    const one = (v) => P.norm(kit.oneLine(v));
    const arr = (v) => (Array.isArray(v) ? v : []).map(one).filter(Boolean);
    const title = one(out.title), mood = one(out.mood), paragraphs = arr(out.paragraphs), highlights = arr(out.highlights);
    if (!title) fails.push('缺少标题'); else if (title.length > LIM.title) fails.push(`标题超过 ${LIM.title} 字`);
    if (!mood) fails.push('缺少心情'); else if (mood.length > LIM.mood || /\d/.test(mood)) fails.push(`心情要 1–${LIM.mood} 个字、不含数字`);
    if (paragraphs.length < LIM.paraMin || paragraphs.length > LIM.paraMax) fails.push('正文要 3–4 段');
    paragraphs.forEach((p, i) => { if (p.length > LIM.para) fails.push(`第 ${i + 1} 段超过 ${LIM.para} 字`); });
    if (highlights.length < LIM.hlMin || highlights.length > LIM.hlMax) fails.push('分享图关键句要 3–4 条');
    highlights.forEach((h, i) => { if (h.length > LIM.hl) fails.push(`关键句 ${i + 1} 超过 ${LIM.hl} 字`); });
    if (fails.length) return { fails };
    redLines([title, mood].concat(paragraphs, highlights), cx.allowed, fails);
    const cand = D.withTexts(cx.template, { title, mood, paragraphs, highlights }, 'saig');
    const v = D.verify(cand, cx.msgs);
    v.checks.filter((c) => !c.ok).forEach((c) => fails.push(`核对未过「${c.label}」` + (c.detail ? '：' + c.detail : '')));
    D.claims(cand, cx.msgs).bad.forEach((b) => fails.push('事实写错：' + b));
    D.unmet(cand, cx.req.items).forEach((it) => fails.push('没写到：' + it.hint));
    const pc = P.check(D.textOf(cand), cx.persona);
    if (!pc.ok) fails.push(`口吻不像「${P.LIST[cx.persona].name}」：风格分 ${Math.round(pc.score * 100)}%，更像「${P.LIST[pc.best].name}」` + (pc.flags.length ? '（扣分：' + pc.flags.join('、') + '）' : ''));
    return {
      fails, style: pc,
      data: { diary: { title, mood, paragraphs, highlights }, verify: { passed: v.passed, total: v.total }, style: { ok: pc.ok, score: pc.score, best: pc.best, hits: pc.hits } }
    };
  }

  async function diary({ res, body, signal }) {
    const persona = kit.str(body.persona);
    if (!P.LIST[persona]) throw kit.bad('persona 只能是 gentle / lively / calm。');
    const viewer = kit.str(body.viewer);
    if (!kit.W.get(viewer)) throw kit.bad('viewer 必须是虚构世界里的同学 id。');
    const raw = Array.isArray(body.messages) ? body.messages : body.diary && Array.isArray(body.diary.messages) ? body.diary.messages : null;
    if (!raw || !raw.length) throw kit.bad('需要这张单的协商记录 messages（只在服务端核对，不发给模型）。');
    if (raw.length > LIM.msgs) throw kit.bad(`协商记录最多 ${LIM.msgs} 条。`);
    const tz = Number.isInteger(body.tz) && Math.abs(body.tz) <= 840 ? body.tz : D.TZ;
    const msgs = D.normalize(raw);
    if (!msgs.length) throw kit.bad('协商记录里没有有效消息。');
    ensureConfigured();

    const template = D.fromThread(msgs, viewer, { persona, tz });
    const tv = D.verify(template, msgs);
    if (!tv.ok) throw kit.bad(`这段协商记录无法逐条核对（模板日记 ${tv.passed}/${tv.total}），不交给模型。`);
    const req = D.requirements(template, msgs);
    const payload = scrubDeep(diaryPayload(template, req));
    const system = diarySystem(persona);
    const draft = [template.title].concat(template.paragraphs, template.highlights).join('\n');

    let attempts = 0;
    let last = null;
    const run = (strict) => {
      attempts++;
      const note = strict
        ? '\n【上一次没通过代码核对，这是最后一次。逐条修正下面的问题】\n' + (last && last.length ? last.map((x) => '- ' + x).join('\n') : '- 没有按要求只输出 JSON 对象') +
          '\n【参考底稿】下面这份底稿已经逐条核对无误。保留它的全部事实、引号里的原话、数字、人名和地点，用你的性格口吻重新组织语言，不要整段照抄：\n' + draft
        : '';
      const allowed = JSON.stringify(payload) + (strict ? '\n' + draft : '');
      return client.chatJSON({
        system,
        messages: [{ role: 'user', content: JSON.stringify(payload) + note }],
        temperature: strict ? 0.3 : 0.7,
        // 日记正文长、核对清单长：qwen4-max 内部推理也计入 max_tokens，实测 2048 会被截断成空回答；
        // 给足上限（按实际用量计费）并放宽到 90 秒。页面先显示模板版，模型写好再替换，不阻塞。
        maxTokens: 6000,
        timeoutMs: 90000,
        signal,
        validate: (o) => {
          const r = checkDiary(o, { template, msgs, req, persona, allowed });
          if (r.fails.length) { last = r.fails; throw fail('模型写的日记没通过核对，已保留模板版本。', r.fails); }
          return r.data;
        }
      });
    };
    let out;
    try {
      out = await run(false);
    } catch (e) {
      if (!(e instanceof AIError) || e.code !== 'BAD_OUTPUT') throw e;
      out = await run(true);   // 最多自动重写 1 次
    }
    sendJSON(res, 200, { ok: true, ...out.data, attempts, ...kit.meta(out) });
  }

  /* ======================= 按性格说一句 ======================= */
  function cleanVars(v) {
    const out = {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
    for (const k of VAR_KEYS) {
      if (v[k] == null || v[k] === '') continue;
      if (NUM_KEYS[k]) {
        const n = Number(v[k]);
        if (!Number.isFinite(n) || n < 0 || n > 10000) throw kit.bad(`vars.${k} 必须是 0–10000 的数字。`);
        out[k] = Math.round(n * 100) / 100;
      } else {
        const s = kit.safeText(kit.str(v[k]), null, { max: LIM.varStr });
        if (s) out[k] = s;
      }
    }
    return out;
  }
  // 这句话必须原样说出的事实（与 TTPersona.USES 一致；类型会转写成动词，不强求）
  function mustOf(intent, vars) {
    const keys = (P.USES[intent] || []).concat(intent === 'privacy_refuse' ? ['field'] : []);
    return uniq(keys.filter((k) => k !== 'kind' && vars[k] != null).map((k) => {
      if (k === 'fee' || k === 'total') return P.fmt(vars[k]) + ' 积分';
      if (k === 'round') return '第 ' + P.fmt(vars[k]) + ' 轮';
      if (k === 'n') return P.fmt(vars[k]) + ' 位';
      if (k === 'reason') return String(vars[k]).replace(/[。！？!?；;，,～\s]+$/, '');
      if (k === 'field') return ({ dorm: '宿舍号', phone: '手机号', schedule: '课表', wechat: '微信号', location: '大致位置' })[vars[k]] || vars[k];
      return vars[k];
    }));
  }
  const squash = (s) => String(s).replace(/\s+/g, '');

  async function personaSay({ res, body, signal }) {
    const persona = kit.str(body.persona);
    if (!P.LIST[persona]) throw kit.bad('persona 只能是 gentle / lively / calm。');
    const intent = kit.str(body.intent);
    if (!P.INTENTS.includes(intent)) throw kit.bad('intent 不在 TTPersona.INTENTS 里。');
    const vars = cleanVars(body.vars);
    ensureConfigured();
    const template = P.say(persona, intent, vars, 0);
    const must = mustOf(intent, vars);
    const facts = {};
    Object.keys(vars).forEach((k) => { facts[VAR_LABEL[k]] = NUM_KEYS[k] ? (k === 'round' ? '第 ' + vars[k] + ' 轮' : k === 'n' ? vars[k] + ' 位' : P.fmt(vars[k]) + ' 积分') : vars[k]; });
    const payload = scrubDeep({ 场景: P.INTENT_LABEL[intent], 场景id: intent, 性格: P.LIST[persona].name, 性格id: persona, 事实: facts, 必须原样出现: must });
    const allowed = JSON.stringify(payload);
    const system = kit.system('persona-say', [
      P.LIST[persona].systemPrompt,
      '任务：用你的性格口吻，把「场景」对应的这件事说成一句话（不超过 60 个汉字）。「必须原样出现」里的每一项都要一字不改地说出来，不要加材料外的数字、人名或地点。',
      '只输出一个 JSON 对象，不要输出其他文字：{"text":"这句话"}'
    ].concat(kit.RED_LINES));

    let attempts = 0;
    let last = null;
    let first = null;
    const run = (strict) => {
      attempts++;
      const note = strict
        ? '\n【上一次没通过代码核对，这是最后一次】\n' + (last && last.length ? last.map((x) => '- ' + x).join('\n') : '- 没有按要求只输出 JSON 对象') +
          '\n参考说法（事实正确）：' + template + '\n请换一种说法，保留全部事实，口吻要更鲜明。'
        : '';
      return client.chatJSON({
        system,
        messages: [{ role: 'user', content: JSON.stringify(payload) + note }],
        temperature: strict ? 0.4 : 0.8,
        maxTokens: 200,
        signal,
        validate: (o) => {
          const fails = [];
          const text = P.norm(kit.oneLine(o.text || o.sentence || o.reply));
          if (!text) fails.push('没有给出这句话');
          else if (text.length > LIM.say) fails.push(`超过 ${LIM.say} 字`);
          let c = null;
          if (text) {
            redLines([text], allowed + (strict ? '\n' + template : ''), fails);
            const miss = must.filter((m) => !squash(text).includes(squash(m)));
            if (miss.length) fails.push('没有原样说出：' + miss.join('、'));
            c = P.check(text, persona);
            if (!first) first = { ok: c.ok, score: c.score, best: c.best };
            if (!c.ok || c.best !== persona) fails.push(`口吻不像「${P.LIST[persona].name}」：风格分 ${Math.round(c.score * 100)}%，更像「${P.LIST[c.best].name}」`);
          }
          if (fails.length) { last = fails; throw fail('模型这句话没通过性格或事实核对，已保留模板说法。', fails); }
          return { text, check: { ok: c.ok, score: c.score, best: c.best, scores: c.scores, hits: c.hits, flags: c.flags } };
        }
      });
    };
    let out;
    try {
      out = await run(false);
    } catch (e) {
      if (!(e instanceof AIError) || e.code !== 'BAD_OUTPUT') throw e;
      out = await run(true);
    }
    sendJSON(res, 200, { ok: true, ...out.data, template, must, attempts, first, ...kit.meta(out) });
  }

  return {
    '/api/ai/diary': { POST: diary },
    '/api/ai/persona-say': { POST: personaSay }
  };
};
