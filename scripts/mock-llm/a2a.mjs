// 模拟模型 · #11 豚豚 A2A：tt-say（按性格改写一句话）、tt-understand（主人的一句话 / 照片 → 意图、回话、任务卡）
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
  // 主人对豚豚说的一句话 → 意图 + 回话 + 任务卡（模拟：用规则解析器冒充模型，只为离线跑通流程）
  'tt-understand': ({ system, last, images }) => {
    const say = String(last || '').replace(/^（当前待确认的任务卡：[^\n]*）\n/, '').replace(/^（主人没打字，只发了这张照片）$/, '');
    const p = (/性格：([^：\n]+)：/.exec(system) || [])[1] || '';
    const tone = (a, b, c) => (/活泼/.test(p) ? a : /冷静/.test(p) ? b : c);
    const hm = /现在是北京时间 (\d{1,2}):(\d{2})/.exec(system); // 和真模型一样，按提示词里的「现在」算截止时间
    const now = hm ? new Date().setHours(Number(hm[1]), Number(hm[2]), 0, 0) : Date.now();
    const r = say ? P.parse(say, now) : null;
    const miss = (r && r.missing) || ['kind', 'time', 'fee', 'dropoff', 'pickup'];
    const vague = ['kind', 'time', 'fee', 'dropoff'].every((k) => miss.includes(k)) && !/帮|带|取|买|送|拿|跑腿|快递|外卖|打印|辅导|讲题/.test(say);
    if (!images && /积分/.test(say) && /给|转|分给|打赏/.test(say) && !/帮我(带|取|拿|买|送)/.test(say)) {
      return { intent: 'ask', reply: tone('积分只能在互助单里流动哦！要不要发一张互助单请对方帮忙？', '积分不能直接给人，只能作为互助单的跑腿费。要发一张互助单吗？', '积分只能在互助单里流动呀，不能直接给同学呢～要不要发一张互助单请对方帮忙呀？'), task: null, guessed: [] };
    }
    if (!images && vague) {
      return { intent: 'chat', reply: tone('在呢在呢！想找人带饭、拿快递，跟我说就行！', '在。需要帮忙的话，说清要什么、送到哪、几点前。', '我在呢～想找人带饭、取快递，直接告诉我就好呀。'), task: null, guessed: [] };
    }
    const t = (r && r.task) || {};
    const G = { pickup: 'pickup', dropoff: 'dropoff', time: 'time', fee: 'fee' };
    return {
      intent: 'task',
      reply: tone('卡片整理好啦！你看一眼就能发！', '任务卡已整理，请确认。', '卡片整理好啦～你看看对不对呀？'),
      task: {
        kind: images ? '带饭' : t.kind || '代取', title: images ? '午饭代带' : t.title || '帮忙跑腿', item: images ? '番茄牛腩饭' : t.item || '物品',
        pickup: t.pickup && !(images && t.pickup === 'print_shop') ? t.pickup : 'canteen2', dropoff: t.dropoff || 'east_pickup',
        deadlineMin: t.deadlineMin || 45, fee: t.fee || 3, budget: images ? 16 : t.budget || 0
      },
      guessed: miss.map((k) => G[k]).filter(Boolean),
      seen: images ? '一张食堂菜单，圈出了番茄牛腩饭（模拟识别）' : null
    };
  }
};
