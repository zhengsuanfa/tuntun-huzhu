'use strict';
// 一句话 → 任务卡（规则解析兜底；模型可用时由 normalize 校验模型输出）
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/core/parse.js');

const T0 = new Date('2026-12-18T16:00:00+08:00').getTime();
const p = (s) => P.parse(s, T0);

test('类型识别不被地点名干扰：“取餐点”里的“餐”不算带饭', () => {
  const r = p('北门驿站有个快递，帮我取到东区取餐点，一小时内，给2积分');
  assert.equal(r.task.kind, '快递');
  assert.equal(r.task.pickup, 'north_gate');
  assert.equal(r.task.dropoff, 'east_pickup');
  assert.equal(r.task.deadlineMin, 60);
});

test('物品抽取：去掉“一下/吗/呢”等口语', () => {
  assert.equal(p('帮我去打印店拿一下资料送到图书馆，半小时内，辛苦费4积分').task.item, '资料');
  assert.equal(p('谁能帮我取个快递吗，北门驿站，送到东区取餐点').task.kind, '快递');
});

test('时间：N 分钟内 / 几点前 / 晚上几点；已过的时间按 60 分钟并提示', () => {
  assert.equal(p('帮我带份饭到东区，40分钟内').task.deadlineMin, 40);
  assert.match(p('帮我带份饭到东区，六点半前').task.deadlineText, /18:30/);
  assert.match(p('帮我带份饭到东区，晚上8点前').task.deadlineText, /20:00/);
  const past = p('帮我带份饭到东区，早上8点前');
  assert.equal(past.task.deadlineMin, 60);
  assert.ok(past.notes.length >= 1);
});

test('宿舍楼栋不作为交接点：改到最近的公共取餐点并说明', () => {
  const r = p('帮我从一食堂带份鸡腿饭到东区3栋，六点半前');
  assert.equal(r.task.dropoff, 'east_pickup');
  assert.ok(r.notes.some((n) => /宿舍/.test(n)));
});

test('提到“元/块/微信转账”：只用虚拟积分并提示；单笔合计不超过 50', () => {
  const r = p('帮我带份饭到东区，给你5块钱，餐费60以内，微信转你');
  assert.ok(r.notes.some((n) => /虚拟积分/.test(n)));
  assert.ok(r.task.fee + r.task.budget <= 50);
});

test('缺字段时给出默认值并列出 missing，交给主人确认', () => {
  const r = p('帮我带份饭');
  assert.equal(r.ok, true);
  assert.ok(r.missing.includes('dropoff') || r.missing.includes('time') || r.missing.includes('fee'));
  assert.ok(r.task.fee > 0);
});

test('normalize：模型给的未知地点、超额金额、离谱时限都会被纠正', () => {
  const t = P.normalize({ kind: '代取', title: '拿资料', item: '资料', pickup: '火星', dropoff: '东区3栋512', deadlineMin: 99999, fee: 999, budget: 999 }, T0);
  assert.equal(t.pickup, 'print_shop');
  assert.equal(t.dropoff, 'east_pickup');
  assert.equal(t.deadlineMin, 720);
  assert.ok(t.fee + t.budget <= 50);
  assert.equal(P.normalize(null, T0), null);
});

test('中文数字', () => {
  assert.equal(P.cnNum('十五'), 15);
  assert.equal(P.cnNum('两'), 2);
  assert.equal(P.cnNum('3.5'), 3.5);
});

test('normalize：主人原话里说了的时间、跑腿费、代垫费以原话为准（模型把「六点半前」估成 30 分钟也会被纠正）', () => {
  const raw = '帮我从一食堂带份鸡腿饭到东区，六点半前，跑腿费3积分，餐费15以内';
  const now = new Date(2026, 11, 18, 14, 9, 37).getTime(); // 带秒数：显示仍是 18:30，不是 18:29
  const t = P.normalize({ kind: '带饭', title: '晚饭代带', item: '鸡腿饭', pickup: 'canteen1', dropoff: 'east_pickup', deadlineMin: 30, fee: 5, budget: 20 }, now, raw);
  assert.equal(t.deadlineMin, 18 * 60 + 30 - (14 * 60 + 9) - 1);
  assert.match(t.deadlineText, /18:30/);
  assert.equal(t.fee, 3);
  assert.equal(t.budget, 15);
  // 原话没说时间：保留模型的估计（仍受 15–720 分钟约束）
  const t2 = P.normalize({ kind: '快递', item: '快递', pickup: 'north_gate', dropoff: 'east_pickup', deadlineMin: 45, fee: 2 }, now, '帮我取个快递到东区取餐点');
  assert.equal(t2.deadlineMin, 45);
  assert.equal(t2.fee, 2);
});
