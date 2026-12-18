// 模拟模型 · #11 豚豚 A2A：tt-say（按性格改写一句话）、task-card-image（一句话 + 照片 → 任务卡）
// 改写只加语气、换标点，原话里的数字、人名、地点一个不少，能通过 server/ai/features/a2a.js 的 checkSay。
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const P = require('../../src/core/parse.js');

const personaOf = (system) => {
  const m = /你的性格：([^：\n]+)：/.exec(system) || [];
  return /活泼/.test(m[1] || '') ? 'lively' : /冷静/.test(m[1] || '') ? 'calm' : 'gentle';
};

function restyle(persona, text) {
  const t = String(text || '').trim();
  let out;
  if (persona === 'lively') {
    out = (/^好嘞/.test(t) ? '冲呀！' : '好嘞！') + t.replace(/。/g, '！').replace(/！+$/, '') + (/[？?]$/.test(t) ? '' : '！');
  } else if (persona === 'calm') {
    out = t.replace(/[呀啦哦～~]/g, '').replace(/呢(?=[，。！？]|$)/g, '').replace(/！/g, '。').replace(/。{2,}/g, '。');
    if (out === t) out = '收到。' + t;
  } else {
    out = /[～~]$/.test(t) || /[？?]$/.test(t) ? '嗯嗯，' + t : t.replace(/[。！!]$/, '') + '呢～';
  }
  return out.length <= 100 ? out : t;
}

export default {
  'tt-say': ({ system, last }) => {
    let j;
    try { j = JSON.parse(last); } catch { j = { text: last }; }
    return restyle(personaOf(system), j.text);
  },
  'task-card-image': ({ last, images }) => {
    const said = (/「([\s\S]*)」/.exec(last) || [])[1] || '';
    const r = said ? P.parse(said, Date.now()) : null;
    const t = (r && r.ok && r.task) || {};
    const fee = r && r.ok && !(r.missing || []).includes('fee') ? t.fee : null;
    return {
      kind: '带饭', title: '午饭代带', item: images ? '番茄牛腩饭' : (t.item || '午饭'),
      pickup: t.pickup && t.pickup !== 'print_shop' ? t.pickup : 'canteen2', dropoff: t.dropoff || 'east_pickup',
      deadlineMin: t.deadlineMin || 45, fee, budget: images ? 16 : 0,
      seen: images ? '一张食堂菜单，圈出了番茄牛腩饭（模拟识别）' : null
    };
  }
};
