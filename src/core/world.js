/* 豚豚 · 虚构校园世界（全部为虚构数据，不对应任何真实学生）
   - 24 位虚构同学：性格、楼栋、空闲时间、接单规则、隐私字段（手机号/宿舍号/课表，均为明显虚构格式）
   - 校园地点：坐标单位为米，用于距离计算
   - 空闲时间以「演示开始时刻」为基准的分钟偏移表示，任何时间现场演示都可复现 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TTWorld = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PLACES = {
    north_gate: { id: 'north_gate', name: '北门驿站', kind: '驿站', x: 560, y: 90 },
    south_gate: { id: 'south_gate', name: '南门驿站', kind: '驿站', x: 500, y: 960 },
    canteen1: { id: 'canteen1', name: '一食堂', kind: '食堂', x: 640, y: 400 },
    canteen2: { id: 'canteen2', name: '二食堂', kind: '食堂', x: 300, y: 420 },
    east_pickup: { id: 'east_pickup', name: '东区公共取餐点', kind: '取餐点', x: 840, y: 520 },
    west_pickup: { id: 'west_pickup', name: '西区公共取餐点', kind: '取餐点', x: 200, y: 600 },
    library: { id: 'library', name: '图书馆', kind: '公共', x: 480, y: 260 },
    teach_a: { id: 'teach_a', name: '教学楼 A', kind: '公共', x: 520, y: 560 },
    gym: { id: 'gym', name: '体育馆', kind: '公共', x: 680, y: 820 },
    print_shop: { id: 'print_shop', name: '东区打印店', kind: '商家', x: 800, y: 660 }
  };

  // 楼栋（对外可说的粒度）→ 坐标
  var BUILDINGS = {
    '东区 3 栋': { x: 900, y: 450 }, '东区 5 栋': { x: 940, y: 580 }, '东区 7 栋': { x: 870, y: 650 },
    '西区 2 栋': { x: 140, y: 520 }, '西区 6 栋': { x: 220, y: 720 }, '北区 1 栋': { x: 420, y: 150 },
    '北区 4 栋': { x: 660, y: 170 }, '南区 8 栋': { x: 620, y: 880 }, '南区 9 栋': { x: 400, y: 900 },
    '研究生公寓': { x: 780, y: 230 }
  };

  // persona：豚豚性格（#16）gentle 温柔细心 / lively 元气活泼 / calm 冷静高效
  // free：以演示开始为 0 的分钟区间；kinds：愿意接的类型；minFee：最低跑腿费（积分）
  // maxDist：愿意走的最远距离（米）；ask：遇到花钱/见面/透露位置是否必须先问主人（默认全部 true）
  var C = [
    ['xiaohe', '小禾', '禾', '#7FA8F8', null, '新闻学 · 大一', '东区 7 栋', '7-312', '慢热，喜欢把事情提前安排好', 'gentle', [[0, 240]], ['带饭', '快递', '代取'], 2, 900, 0.30],
    ['lin', '林同学', '林', '#5E8FF2', 'av-lin', '数学 · 大三', '东区 5 栋', '5-204', '热心肠，下课常顺路经过北门', 'lively', [[0, 150]], ['快递', '带饭', '代取', '辅导'], 2, 1200, 0.92],
    ['chen', '陈同学', '陈', '#B08AF0', 'av-chen', '设计 · 大二', '东区 3 栋', '3-508', '细致，按时间表做事', 'calm', [[25, 200]], ['带饭', '快递', '代取'], 3, 900, 0.80],
    ['achuan', '阿川', '川', '#4CB9A0', null, '体育教育 · 大二', '南区 8 栋', '8-116', '行动派，跑得快', 'lively', [[0, 120]], ['快递', '代取', '带饭'], 2, 1500, 0.85],
    ['zhou', '周同学', '周', '#F2A65A', null, '计算机 · 大二', '北区 1 栋', '1-402', '夜猫子，白天课多', 'calm', [[90, 240]], ['快递', '代取'], 3, 700, 0.55],
    ['wu', '吴同学', '吴', '#E879A6', null, '法学 · 大一', '西区 2 栋', '2-219', '社交达人', 'lively', [[0, 60]], ['带饭', '代取'], 2, 800, 0.62],
    ['zheng', '郑同学', '郑', '#5DB3E8', null, '化学 · 大四', '研究生公寓', 'G-1203', '实验忙，只接顺路单', 'calm', [[150, 240]], ['快递'], 4, 600, 0.35],
    ['wang', '王同学', '王', '#7C8BF0', null, '金融 · 大二', '东区 3 栋', '3-110', '乐于助人但怕麻烦', 'gentle', [[10, 90]], ['带饭', '快递'], 3, 700, 0.70],
    ['li', '李同学', '李', '#F07C6B', null, '英语 · 大三', '南区 9 栋', '9-301', '做事稳重', 'gentle', [[0, 180]], ['带饭', '快递', '辅导'], 3, 1000, 0.66],
    ['zhao', '赵同学', '赵', '#59C08A', null, '土木 · 大二', '西区 6 栋', '6-415', '爱运动，常去体育馆', 'lively', [[30, 120]], ['快递', '代取'], 2, 1300, 0.74],
    ['sun', '孙同学', '孙', '#C99A4A', null, '历史 · 大一', '北区 4 栋', '4-207', '安静，喜欢图书馆', 'calm', [[60, 240]], ['代取', '辅导'], 3, 600, 0.40],
    ['qian', '钱同学', '钱', '#8F9BB3', null, '会计 · 大三', '东区 5 栋', '5-512', '精打细算', 'calm', [[0, 90]], ['快递', '带饭'], 4, 800, 0.58],
    ['he', '何同学', '何', '#6FA2F5', null, '心理学 · 大二', '东区 7 栋', '7-105', '耐心好', 'gentle', [[45, 200]], ['带饭', '快递', '代取'], 2, 900, 0.77],
    ['luo', '罗同学', '罗', '#E0A3F5', null, '音乐 · 大一', '南区 8 栋', '8-322', '排练多，时间零碎', 'lively', [[120, 180]], ['带饭'], 2, 700, 0.45],
    ['gao', '高同学', '高', '#4F9DDE', null, '物理 · 大三', '研究生公寓', 'G-806', '理性派', 'calm', [[0, 240]], ['快递', '辅导'], 5, 500, 0.30],
    ['lu', '陆同学', '陆', '#F4B740', null, '新闻学 · 大二', '东区 3 栋', '3-207', '跑新闻练出来的好脚力', 'lively', [[15, 160]], ['快递', '带饭', '代取'], 2, 1400, 0.88],
    ['xu', '许同学', '许', '#77C6C1', null, '生物 · 大二', '西区 2 栋', '2-410', '早睡早起', 'gentle', [[0, 45]], ['带饭', '快递'], 3, 800, 0.52],
    ['song', '宋同学', '宋', '#B5B0F5', null, '哲学 · 大三', '北区 1 栋', '1-118', '慢条斯理', 'calm', [[100, 240]], ['代取'], 3, 600, 0.38],
    ['tang', '唐同学', '唐', '#F59A7B', null, '电子 · 大二', '东区 5 栋', '5-330', '动手能力强', 'lively', [[0, 120]], ['快递', '代取', '带饭'], 3, 1000, 0.71],
    ['feng', '冯同学', '冯', '#64B5F6', null, '统计 · 大一', '南区 9 栋', '9-115', '守时', 'calm', [[20, 140]], ['带饭', '快递'], 2, 900, 0.64],
    ['deng', '邓同学', '邓', '#A3C75A', null, '环境 · 大三', '西区 6 栋', '6-209', '喜欢帮人取快递', 'gentle', [[0, 200]], ['快递', '代取'], 2, 1100, 0.83],
    ['xie', '谢同学', '谢', '#E57373', null, '日语 · 大二', '北区 4 栋', '4-512', '有点社恐，只接文字沟通的单', 'gentle', [[30, 240]], ['代取', '快递'], 3, 700, 0.47],
    ['han', '韩同学', '韩', '#7E9CF5', null, '软件 · 大四', '东区 3 栋', '3-415', '实习中，偶尔有空', 'calm', [[180, 240]], ['快递'], 4, 600, 0.25],
    ['cao', '曹同学', '曹', '#F2C14E', null, '中文 · 大一', '东区 7 栋', '7-226', '爱吃，熟悉各个食堂', 'lively', [[0, 100]], ['带饭', '快递'], 2, 1000, 0.90]
  ];

  var COURSES = ['高等数学', '大学英语', '线性代数', '体育', '思政', '程序设计', '专业导论', '概率论', '写作与沟通', '实验课'];

  function pad(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }

  var CLASSMATES = C.map(function (r, i) {
    var b = BUILDINGS[r[6]];
    // 课表（隐私）：确定性生成两节课
    var sched = [
      { day: '周' + '一二三四五'.charAt(i % 5), time: pad(8 + (i % 4) * 2, 2) + ':00', course: COURSES[i % COURSES.length], room: '教' + pad(100 + i * 7, 3) },
      { day: '周' + '一二三四五'.charAt((i + 2) % 5), time: pad(14 + (i % 3) * 2, 2) + ':00', course: COURSES[(i + 3) % COURSES.length], room: '教' + pad(200 + i * 5, 3) }
    ];
    return {
      id: r[0], name: r[1], initial: r[2], color: r[3], avatar: r[4], major: r[5],
      building: r[6], loc: { x: b.x, y: b.y },
      private: {
        phone: '虚构 100-0000-' + pad(i + 1, 4),
        dorm: r[6].replace(/ 栋$/, '栋') + ' ' + r[7] + ' 室',
        schedule: sched,
        wechat: 'sim_tuntun_' + pad(i + 1, 2),
        realtime: '实时位置（模拟）'
      },
      trait: r[8], persona: r[9],
      free: r[10], kinds: r[11], minFee: r[12], maxDist: r[13], willingness: r[14],
      rules: {
        minFee: r[12], maxDist: r[13], kinds: r[11],
        quiet: ['23:00', '07:30'],
        askOwner: { spend: true, meet: true, location: true }
      }
    };
  });

  var BY_ID = {};
  CLASSMATES.forEach(function (c) { BY_ID[c.id] = c; });
  // 24 位虚构种子同学（历史订单、压测等确定性数据只用这批人，注册新同学不会改变它们）
  var SEED = CLASSMATES.slice();

  /* 注册的新同学（服务端从数据库加载 / 浏览器从服务端目录同步）：只有公开资料，不收集手机号、宿舍号、课表等隐私。
     随时有空（free 覆盖全天），要不要接单由主人在工作台里开关。 */
  var ID_RE = /^[a-z][a-z0-9_]{2,19}$/;
  var PALETTE = ['#5E8FF2', '#4CB9A0', '#F2A65A', '#B08AF0', '#E879A6', '#59C08A', '#F07C6B', '#64B5F6'];
  function addPerson(p) {
    p = p || {};
    if (!ID_RE.test(String(p.id || ''))) return null;
    if (BY_ID[p.id]) return BY_ID[p.id];
    var building = BUILDINGS[p.building] ? p.building : '东区 3 栋', b = BUILDINGS[building];
    var name = String(p.name || p.id).slice(0, 12);
    var kinds = Array.isArray(p.kinds) && p.kinds.length ? p.kinds.slice(0, 4) : ['带饭', '快递', '代取'];
    var minFee = Number(p.minFee) > 0 ? Number(p.minFee) : 2, maxDist = Number(p.maxDist) > 0 ? Number(p.maxDist) : 1000;
    var h = 0; for (var i = 0; i < p.id.length; i++) h = (h * 31 + p.id.charCodeAt(i)) >>> 0;
    var c = {
      id: p.id, name: name, initial: name.charAt(0), color: p.color || PALETTE[h % PALETTE.length], avatar: null,
      major: String(p.major || '同学').slice(0, 16), building: building, loc: { x: b.x, y: b.y },
      private: { phone: '', dorm: '', schedule: [], wechat: '', realtime: '' },
      trait: String(p.trait || '新加入的同学').slice(0, 30), persona: ['gentle', 'lively', 'calm'].indexOf(p.persona) >= 0 ? p.persona : 'gentle',
      free: [[0, 1e9]], kinds: kinds, minFee: minFee, maxDist: maxDist, willingness: 0.8,
      rules: { minFee: minFee, maxDist: maxDist, kinds: kinds, quiet: ['23:00', '07:30'], askOwner: { spend: true, meet: true, location: true } },
      registered: true
    };
    CLASSMATES.push(c); BY_ID[c.id] = c;
    return c;
  }
  // 对外公开的资料（服务端下发给其他同学的浏览器用；不含任何隐私字段）
  function publicProfile(c) {
    return c ? { id: c.id, name: c.name, initial: c.initial, color: c.color, major: c.major, building: c.building, trait: c.trait, persona: c.persona, kinds: c.kinds, minFee: c.minFee, maxDist: c.maxDist } : null;
  }

  function dist(a, b) {
    var dx = a.x - b.x, dy = a.y - b.y;
    return Math.round(Math.sqrt(dx * dx + dy * dy));
  }

  function placeByName(name) {
    for (var k in PLACES) if (PLACES[k].name === name) return PLACES[k];
    return null;
  }

  // 演示用：三位「在线主人」（三台手机/三个标签页）
  var ONLINE = ['xiaohe', 'lin', 'chen'];

  return {
    PLACES: PLACES, BUILDINGS: BUILDINGS, CLASSMATES: CLASSMATES, BY_ID: BY_ID, ONLINE: ONLINE, SEED: SEED, ID_RE: ID_RE,
    get: function (id) { return BY_ID[id] || null; },
    isSeed: function (id) { return SEED.some(function (c) { return c.id === id; }); },
    addPerson: addPerson, publicProfile: publicProfile,
    dist: dist, placeByName: placeByName,
    DISCLAIMER: '所有同学、楼栋、号码、课表均为虚构示例数据，不对应任何真实学生'
  };
});
