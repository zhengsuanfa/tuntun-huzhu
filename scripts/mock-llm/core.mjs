// 模拟模型 · 已有接口的固定回答：task-card / tt-reply / escrow-chat / order-draft / review-brief
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const P = require('../../src/core/parse.js');

const personaOf = (system) => (/活泼|冲呀|好嘞/.test(system) ? 'lively' : /冷静|简洁直接/.test(system) ? 'calm' : 'gentle');

export default {
  'task-card': ({ last }) => {
    const r = P.parse(last, Date.now());
    const t = (r && r.task) || {};
    return {
      kind: t.kind || '带饭', title: t.title || '帮忙跑腿', item: t.item || '午饭',
      pickup: t.pickup || 'canteen1', dropoff: t.dropoff || 'east_pickup',
      deadlineMin: t.deadlineMin || 60, fee: t.fee || 3, budget: t.budget || 0
    };
  },
  'tt-reply': ({ system, last }) => {
    const p = personaOf(system);
    const topic = last.replace(/\s+/g, '').slice(0, 12);
    if (p === 'lively') return `收到收到！「${topic}」这事包在我身上，冲呀！`;
    if (p === 'calm') return `已了解：${topic}。需要发单的话，告诉我时间、地点和跑腿费。`;
    return `好呀～「${topic}」我记下啦，需要找同学帮忙的话随时叫我呢。`;
  },
  'escrow-chat': ({ last }) => `（模拟模型）关于「${last.slice(0, 20)}」：下单时积分先冻结在担保里，确认收到才放给跑腿人；超时没人接会自动退回。所有操作都需要你在界面上亲自点。`,
  'order-draft': ({ last }) => {
    const amt = (/(\d+(?:\.\d+)?)\s*(积分|元|块)?/.exec(last) || [])[1];
    const sec = /半分钟|30\s*秒/.test(last) ? 30 : /一分钟|60\s*秒/.test(last) ? 60 : /15\s*秒/.test(last) ? 15 : null;
    const title = last.replace(/[，,。].*$/, '').replace(/\d+(\.\d+)?\s*(积分|元|块)?/g, '').replace(/帮我|请/g, '').trim().slice(0, 20) || '帮忙跑腿';
    return { title, amount: amt ? Number(amt) : null, currency: /元/.test(last) ? '元' : /块/.test(last) ? '块' : amt ? '积分' : null, timeoutSec: sec };
  },
  'review-brief': ({ images }) => ({
    summary: '委托人与跑腿人对是否按约送达存在分歧（模拟模型）。',
    facts: ['订单已由跑腿人标记送达', '委托人在送达后发起争议'],
    imageFindings: images ? '凭证图片显示一份外卖放在取餐架上（模拟描述）。' : null,
    suggestion: 'unclear', confidence: 'low',
    rationale: '现有材料无法确认交接是否完成，建议人工联系双方核实（模拟模型）。',
    missing: ['交接时间的旁证', '取餐点监控或照片']
  })
};
