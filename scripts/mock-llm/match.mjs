// 模拟模型 · #15 需求匹配：match-reasons（每位候选人一句理由，同序同 id，数字只用 TA 自己的 factors）
const payloadOf = (last) => {
  const i = last.indexOf('{');
  try { return JSON.parse(last.slice(i)); } catch { return {}; }
};

export default {
  'match-reasons': ({ last }) => {
    const p = payloadOf(last);
    const pk = (p.task && p.task.pickup) || '取件点';
    const kind = (p.task && p.task.kind) || '';
    return {
      reasons: (p.candidates || []).map((c) => {
        const f = c.factors || {};
        const tags = c.tags || [];
        const bits = [];
        bits.push(f.free === '' ? '时间待定' : (/前有空/.test(f.free) && tags.includes('现在可接') ? '现在就有空' : f.free));
        bits.push(`离${pk} ${f.distance} 米`);
        if (tags.includes('常接' + kind)) bits.push('常接' + kind);
        else if (tags.includes('路线顺路')) bits.push('顺路');
        bits.push(`信用 ${f.credit}`);
        let text = bits.join('，');
        while (text.length > 28 && bits.length > 2) { bits.splice(bits.length - 2, 1); text = bits.join('，'); }
        return { id: c.id, text };
      })
    };
  }
};
