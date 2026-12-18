// 模拟模型 · #14 互评与信用：credit-explain / fraud-review / rating-tags
// 只用材料里的数字，输出必须能通过 server/ai/features/credit.js 的校验。
const factsOf = (last) => {
  const i = last.indexOf('{');
  try { return JSON.parse(last.slice(i)); } catch { return {}; }
};
const fit = (s, max) => (s.length <= max ? s : s.slice(0, max));

const KEYWORDS = [
  [/准时|按时|很快|超快|及时送到|没迟到/, ['准时送达', '准时取件', '交接准时']],
  [/热|完好|没洒|包装|仔细/, ['物品完好']],
  [/沟通|回复|回消息|报备|告诉我/, ['沟通顺畅', '主动报备进度']],
  [/靠谱|放心|下次还找/, ['很靠谱']],
  [/(?<!没)迟到/, ['迟到较久']],
  [/晚了|迟了|慢|等了/, ['稍有延迟', '等待较久', '迟到较久']],
  [/清楚|详细/, ['描述清楚']],
  [/礼貌|客气|谢谢/, ['很有礼貌']],
  [/爽快|痛快|干脆/, ['爽快']],
  [/顺利|交接/, ['交接顺利']],
  [/态度/, ['态度一般']],
  [/联系不上|不回/, ['联系不上']]
];

export default {
  'credit-explain': ({ last }) => {
    const f = factsOf(last);
    let s = `${f.name}的信用分 ${f.score}（${f.level}）`;
    if (f.counted) s += `：计入 ${f.counted} 单、完成 ${f.completed} 单`;
    if (f.ratings) s += `，平均 ${f.avgRating} 星`;
    const pen = [];
    if (f.timeout) pen.push(`超时 ${f.timeout} 单`);
    if (f.disputed) pen.push(`争议 ${f.disputed} 单`);
    if (f.fraudCount) pen.push(`刷分 ${f.fraudCount} 起`);
    if (pen.length) s += `；${pen.join('、')}被扣了分`;
    s = fit(s + '。', 80);
    const r = f.rules || {};
    const tips = [];
    if (f.fraudCount) tips.push(`互刷好评会被识别，每起扣 ${r.fraudPenalty} 分`);
    if (f.timeout) tips.push(`接单前先估好时间，超时每单扣 ${r.timeoutPenalty} 分`);
    if (f.disputed) tips.push('交接时当面确认物品，减少争议');
    tips.push('完成后记得和对方互评，评价越多分数越稳');
    tips.push('路上有变化及时报备进度');
    return { summary: s, tips: tips.slice(0, 3) };
  },
  'fraud-review': ({ last }) => {
    const f = factsOf(last);
    const names = (f.people || []).map((p) => p.name).join('、');
    const st = f.stats || {};
    const why = [`命中 ${f.orderCount} 单，这些评价已不计分`];
    (f.scores || []).slice(0, 1).forEach((x) => why.push(`${x.name}识别前 ${x.before} 分，识别后 ${x.after} 分`));
    if (f.pattern === 'mutual' && st.fiveShare) why.push(`双方互给 5★ 占两人全部订单的 ${st.fiveShare}`);
    if (f.pattern === 'ring' && st.reverse != null) why.push(`环内反向下单只有 ${st.reverse} 单，像是轮流刷`);
    if (f.pattern === 'burst' && st.spanMin != null) why.push(`${st.spanMin} 分钟内收到 ${st.ratings} 条 5★，用时中位数 ${st.medianDuration} 分钟`);
    return {
      summary: fit(`${f.label}：${names}之间 ${f.orderCount} 单好评高度集中，符合公开规则。`, 80),
      why: why.slice(0, 3).map((x) => fit(x, 50)),
      suggestion: 'keep_flag'
    };
  },
  'rating-tags': ({ last }) => {
    const p = factsOf(last);
    const allowed = p.allowedTags || [];
    const c = String(p.comment || '');
    const tags = [];
    KEYWORDS.forEach(([rx, cands]) => {
      if (!rx.test(c)) return;
      const t = cands.find((x) => allowed.includes(x));
      if (t && !tags.includes(t)) tags.push(t);
    });
    const abusive = /傻|滚开|滚蛋|去死|垃圾|废物|脑残|白痴/.test(c);
    const privacy = /\[已隐藏\]/.test(c);
    const note = abusive ? '换个温和点的说法，对方更容易接受' : privacy ? '评价里别写联系方式，提交时会被打码' : '';
    return { tags: tags.slice(0, 3), flags: { abusive, privacy }, note };
  }
};
