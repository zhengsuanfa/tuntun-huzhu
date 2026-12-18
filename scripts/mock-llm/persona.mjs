// 模拟模型 · #16 豚豚性格与豚豚日记：persona-diary / persona-say
// 只读提示词里的公开事实和「必须写到」清单，按三种性格的口吻拼出能通过代码核对的回答（TTDiary.verify / claims / TTPersona.check），
// 用于没有密钥时的界面联调与测试。真实验收必须走 SAIG。

// 用户消息第一行是 JSON 材料；第 2 次（重写）时后面会追加失败原因与底稿
function payloadOf(last) {
  try { return JSON.parse(String(last || '').split('\n')[0]); } catch { return null; }
}
const strip = (s) => String(s || '').replace(/[。！？!?；;，,～\s]+$/, '');
const J = (a, sep) => a.filter(Boolean).join(sep == null ? '，' : sep);

function end(p, s, i) {
  s = strip(s);
  if (!s) return '';
  if (p === 'gentle') return s + ['呢。', '哦。', '呀～', '呢～'][i % 4];
  if (p === 'lively') return s + '！';
  return s + '。';
}
function numbered(label, list) { return list.length ? label + '：' + list.map((s, i) => (i + 1) + '）' + strip(s)).join('；') + '。' : ''; }

function writeDiary(x) {
  const p = x.性格id, f = x.最终事实 || x.事实 || {}, items = x.必须写到 || [];
  const kind = f.事项 || '互助', item = f.物品 ? '（' + f.物品 + '）' : '';
  const hint = (it) => it.要点;
  const isPublish = (it) => /发布|发出/.test(it.要点) && /同意|没有同意/.test(it.要点);
  const isMatch = (it) => /第 \d+ 轮问了|婉拒|接单|撤回|决定接这单|决定不接这单/.test(it.要点);
  const isEnd = (it) => /^放款|^退回|复核|订单撤回| 星/.test(it.要点);
  const open = items.filter(isPublish).map(hint);
  const match = items.filter((it) => !isPublish(it) && !isEnd(it) && isMatch(it)).map(hint);
  const nego = items.filter((it) => !isPublish(it) && !isEnd(it) && !isMatch(it)).map(hint);
  const tail = items.filter((it) => !isPublish(it) && isEnd(it)).map(hint);
  const outcome = String(f.结果 || '').split(' · ')[0] || '记录完成';
  let title, mood, paragraphs;

  if (p === 'calm') {
    title = kind + '记录：' + outcome;
    mood = '顺利';
    paragraphs = [
      J(['日期：' + x.日期, '需求：' + kind + item, f.取件点 && '取件：' + f.取件点, f.交接地点 && '交接：' + f.交接地点, f.时间 && '时间：' + f.时间, f.跑腿费 && '跑腿费：' + f.跑腿费], '；') + '。' + open.map((s) => end(p, s)).join(''),
      numbered('匹配', match),
      numbered('协商', nego),
      numbered('结算', tail)
    ];
  } else if (p === 'lively') {
    title = kind + '单，搞定！';
    mood = '超开心';
    paragraphs = [
      J([x.日期 + '！' + kind + item + '！', f.时间 && f.时间 + '！', f.交接地点 && f.交接地点 + '！', f.跑腿费 && '跑腿费 ' + f.跑腿费 + '！'], '') + open.map((s) => end(p, s)).join('') + '冲！',
      match.map((s) => end(p, s)).join(''),
      nego.map((s) => end(p, s)).join(''),
      tail.map((s) => end(p, s)).join('') + '收工！'
    ];
  } else {
    title = '今天的' + kind + '小记';
    mood = '安心';
    paragraphs = [
      x.日期 + '，' + J(['你想请人帮忙' + kind + item, f.时间 && f.交接地点 && f.时间 + '送到' + f.交接地点, f.跑腿费 && '跑腿费 ' + f.跑腿费]) + '呢。' + open.map((s, i) => end(p, s, i)).join('') + '别担心，我一直帮你盯着哦～',
      match.map((s, i) => end(p, s, i)).join(''),
      nego.map((s, i) => end(p, s, i + 1)).join(''),
      tail.map((s, i) => end(p, s, i + 2)).join('') + '今天也辛苦啦，谢谢你相信我呀～'
    ];
  }
  paragraphs = paragraphs.filter((s) => strip(s));
  // 正文最多 5 段：把空的协商段去掉后仍不足 2 段时，补一句事实
  if (paragraphs.length < 2) paragraphs.push(end(p, '交接地点 ' + (f.交接地点 || '公共地点')));

  const pre = { accept: '成交：', close: '结算：', rating: '评价：' };
  const kindOf = (h) => (/接单$/.test(h) ? 'accept' : /^放款|^退回|复核/.test(h) ? 'close' : / 星/.test(h) ? 'rating' : null);
  let highlights = items.map(hint).filter((h) => kindOf(h)).map((h, i) => (p === 'calm' ? pre[kindOf(h)] + strip(h) + '。' : end(p, h, i))).filter((h) => h.length <= 36).slice(0, 4);
  if (highlights.length < 2) highlights = highlights.concat([end(p, (p === 'calm' ? '交接：' : '交接地点 ') + (f.交接地点 || '公共地点')), end(p, (p === 'calm' ? '结果：' : '结果 ') + outcome, 1)]).slice(0, 4);
  return { title, mood, paragraphs, highlights };
}

function saySentence(x) {
  const p = x.性格id, must = x.必须原样出现 || [], facts = x.事实 || {};
  const scene = x.场景 || '这件事';
  if (p === 'calm') {
    const label = { 对方: '对象', 主人: '对象', 被问的信息: '字段', 人数: '范围' };
    const pairs = Object.keys(facts).filter((k) => must.includes(String(facts[k]))).map((k) => (label[k] || k) + '：' + facts[k]);
    const rest = must.filter((m) => !Object.keys(facts).some((k) => String(facts[k]) === m)).map((m) => '说明：' + m);
    const parts = pairs.concat(rest);
    return '事项：' + scene + (parts.length ? '；' + parts.join('；') : '') + '。';
  }
  if (p === 'lively') return '好嘞！' + scene + '！' + (must.length ? must.join('！') + '！' : '') + '冲！';
  return '关于' + scene + '呀，' + (must.length ? must.join('，') + '，' : '') + '我都帮你记好啦，别着急呢～';
}

export default {
  'persona-diary': ({ last }) => {
    const x = payloadOf(last);
    if (!x) return { title: '豚豚日记', mood: '平静', paragraphs: ['（模拟模型）没读到材料。'], highlights: [] };
    return writeDiary(x);
  },
  'persona-say': ({ last }) => {
    const x = payloadOf(last);
    if (!x) return { text: '（模拟模型）没读到材料。' };
    return { text: saySentence(x) };
  }
};
