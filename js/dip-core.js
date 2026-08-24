// ============================================================
// DIP 排产系统 - 核心逻辑层 (dip-core.js)
// 由 scripts/split-logic.js 从 production-schedule.html 自动拆分生成
// 包含: DIP节拍算法 / 表格列定义 / 工具函数 / 排产算法 / 数据初始化
// 所有函数保持全局可见(兼容组件调用), 同时挂载到 window.DIP 命名空间
// ============================================================

// ============================================================
// 1. DIP 节拍算法 (从 dip-station-balance.html 移植)
// ============================================================
const BALANCE_FACTOR = 0.85;
const PANEL_HANDLING_TIME = 3;
const PIN_TIME_DEFAULTS = { pinHighAdd: 1.5, pinMidAdd: 0.9, pinLowAdd: 0.5 };
const SELECTIVE_SPOT_TIME = 0.2;
const SELECTIVE_DRAG_SPEED = 10;
const SELECTIVE_SOLDER_SUCK_TIME = 0.2;
const SELECTIVE_CONVEYOR_TIME = 3;
const SELECTIVE_MOVE_FEED_TIME = 15;
const SELECTIVE_AIR_SPEED = 400;
const SELECTIVE_MARGIN_FACTOR = 1.1;

const COMPONENT_TYPES = [
  { id: 'tiny_heat', name: '微小热容量器件', speedMult: 1.35 },
  { id: 'pin_header', name: '单/双排插针', speedMult: 1.1 },
  { id: 'standard_dip', name: '标准DIP/SIP器件', speedMult: 1.0 },
  { id: 'multi_conn', name: '多排连接器', speedMult: 0.8 },
  { id: 'fine_pitch', name: '细间距连接器', speedMult: 0.7 },
  { id: 'relay_transformer', name: '继电器/变压器/电感', speedMult: 0.7 },
  { id: 'large_heat', name: '大热容量连接器', speedMult: 0.6 },
  { id: 'big_cap', name: '大容量电解电容', speedMult: 0.6 },
  { id: 'terminal', name: '接线端子/大电流座', speedMult: 0.55 },
  { id: 'fpc', name: '极细间距/FPC连接器', speedMult: 0.5 },
  { id: 'spot_only', name: '仅单点焊接', speedMult: 0 }
];
const COMPONENT_SPEED_MAP = {};
COMPONENT_TYPES.forEach(t => { COMPONENT_SPEED_MAP[t.id] = t.speedMult; });

const STATIONS = [
  { id: 'prep', name: '供料准备组', short: '准备', type: 'manual', desc: '贴防焊胶、治具准备、来料分拣', baseTime: 10, perCompTime: 0.3, color: '#f59e0b' },
  { id: 'insertion', name: '人工插件', short: '插件', type: 'manual', desc: '手工插入穿孔元件', color: '#3b82f6' },
  { id: 'soldering', name: '焊接工站', short: '焊接', type: 'machine', desc: '波峰焊/选择性波峰焊', cycleTime: 20, color: '#ef4444' },
  { id: 'inspection', name: '人工检测', short: '检测', type: 'manual', desc: '焊接后目检、焊点/位置/极性确认', baseTime: 5, perCompTime: 0.5, color: '#14b8a6' }
];

const pinCountOptions = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 16, 18, 20, 24, 28, 32, 40, 64, 120];
const DEFAULT_FEATURE_ROWS = [
  { id: 'fr_1', name: '标准无极性件', qty: 15, polarity: false, pinCount: 2, smallSize: false, patchLocation: '' },
  { id: 'fr_2', name: '有极性标准件', qty: 11, polarity: true,  pinCount: 2, smallSize: false, patchLocation: '' },
  { id: 'fr_3', name: '小尺寸件',     qty: 3,  polarity: false, pinCount: 2, smallSize: true, patchLocation: '' },
  { id: 'fr_4', name: '小尺寸+极性件',qty: 6,  polarity: true,  pinCount: 2, smallSize: true, patchLocation: '' },
  { id: 'fr_5', name: '3脚有极性',    qty: 2,  polarity: true,  pinCount: 3, smallSize: false, patchLocation: '' },
  { id: 'fr_6', name: '4脚有极性',    qty: 3,  polarity: true,  pinCount: 4, smallSize: false, patchLocation: '' },
  { id: 'fr_7', name: '多脚IC(8脚)',  qty: 3,  polarity: true,  pinCount: 8, smallSize: false, patchLocation: '' },
  { id: 'fr_8', name: '多脚+定位柱',  qty: 2,  polarity: false, pinCount: 8, smallSize: false, patchLocation: '' }
];

function computeFeatureTime(features, insertBaseTime, pinCfg) {
  let time = insertBaseTime != null ? insertBaseTime : 5.89;
  if (features.polarity) time += 0.5;
  if (features.smallSize) time += 2.0;
  const pins = features.pinCount || 2;
  const pc = Object.assign({}, PIN_TIME_DEFAULTS, pinCfg || {});
  if (pins > 10) time += pc.pinHighAdd;
  else if (pins > 7) time += pc.pinMidAdd;
  else if (pins > 4) time += pc.pinLowAdd;
  return Math.round(time * 100) / 100;
}

function safeNum(v, def = 0) { const n = parseFloat(v); return isNaN(n) ? def : n; }
function safeInt(v, def = 0) { const n = parseInt(v, 10); return isNaN(n) ? def : n; }
function clampMin(v, min) { return Math.max(min, v); }
function fmt(n, d = 1) { return n === Infinity || isNaN(n) ? '--' : n.toFixed(d); }

function calculateDipTakt(params) {
  const {
    boardQty, featureRows, insertBaseTime = 5.89, fatigueRate = 0.03, componentErrorRate = 0.01,
    prepBaseTime = 10, prepPerCompTime = 0.3, inspectBaseTime = 5, inspectPerCompTime = 0.5,
    solderingType = 'wave', solderCycle = 20, panelCount = 1, pinTimeConfig = null,
    spotTime = 0.2, dragSpeed = 10, solderSuckTime = 0.2, moveFeedTime = 15,
    selectiveModules = null, conveyorBetweenModules = 3, airSpeed = 400, marginFactor = 1.1
  } = params;

  const boardsPerPanel = Math.max(1, safeInt(panelCount));
  const totalPanels = Math.ceil(boardQty / boardsPerPanel);
  const totalComponents = (featureRows || []).reduce((s, r) => s + safeNum(r.qty), 0);

  // 计算各工站
  const stations = STATIONS.map(cfg => {
    let workTime = 0;
    if (cfg.id === 'insertion') {
      workTime = (featureRows || []).reduce((sum, r) => sum + safeNum(r.qty) * computeFeatureTime(r, insertBaseTime, pinTimeConfig), 0);
      workTime = workTime * (1 + fatigueRate * Math.max(0, boardQty) / 1000);
      workTime = workTime * (1 + componentErrorRate * Math.max(0, boardQty) / 1000);
    } else if (cfg.id === 'prep') {
      workTime = prepBaseTime + prepPerCompTime * totalComponents;
    } else if (cfg.id === 'inspection') {
      workTime = inspectBaseTime + inspectPerCompTime * totalComponents;
    } else if (cfg.id === 'soldering') {
      if (solderingType === 'selective' && selectiveModules) {
        const modTimes = [];
        ['sm1','sm2','sm3'].forEach(k => {
          const m = selectiveModules[k];
          if (m && m.enabled) {
            const spots = safeInt(m.spotCount);
            const dragLen = safeNum(m.dragLength);
            const dragSegs = safeInt(m.dragSegments);
            const airDist = safeNum(m.airDistance);
            const modSpeedMult = m.type && COMPONENT_SPEED_MAP[m.type] != null ? COMPONENT_SPEED_MAP[m.type] : 1;
            const effectiveDragSpeed = Math.max(0.1, safeNum(dragSpeed) * modSpeedMult);
            const dragTime = modSpeedMult === 0 ? 0 : (dragLen / effectiveDragSpeed);
            const t = (spots * (safeNum(spotTime) + safeNum(solderSuckTime)) + dragTime + dragSegs * safeNum(solderSuckTime) + (airDist / Math.max(0.1, safeNum(airSpeed)))) * (marginFactor > 0 ? marginFactor : 1);
            modTimes.push(t);
          }
        });
        const activeCount = modTimes.length;
        const bottleneck = activeCount > 0 ? Math.max(...modTimes) : 0;
        const convTotal = activeCount > 1 ? (activeCount - 1) * safeNum(conveyorBetweenModules) : 0;
        workTime = bottleneck + convTotal + safeNum(moveFeedTime);
      } else {
        workTime = safeNum(solderCycle);
      }
    }
    if (cfg.type !== 'machine') {
      workTime = PANEL_HANDLING_TIME + workTime * boardsPerPanel;
    }
    return { id: cfg.id, name: cfg.name, workTime };
  });

  // 计算 takt 和产线配置
  const stationDetails = stations.map(s => {
    const cfg = STATIONS.find(c => c.id === s.id);
    const isManual = cfg.type === 'manual';
    return { ...s, isManual, type: cfg.type, color: cfg.color, desc: cfg.desc };
  });

  return { stationDetails, totalComponents, boardsPerPanel, totalPanels };
}

// 根据"班次+订单数+辅助/插件/检查人数+产线数量"反推每小时产能 + 预计完成时间
function estimateHours(params) {
  const {
    boardQty,                // 订单数量(块)
    lineCount = 1,           // 产线数量
    auxCount = 0,            // 辅助人数
    insertionCount,          // 人工插件人数
    inspectCount,            // 检查补焊人数
    featureRows,             // BOM 特征行
    solderingType = 'wave',
    solderCycle = 20,
    prepBaseTime = 10, prepPerCompTime = 0.3,
    insertBaseTime = 5.89, fatigueRate = 0.03, componentErrorRate = 0.01,
    inspectBaseTime = 5, inspectPerCompTime = 0.5,
    panelCount = 1,
    selectiveModules = null, spotTime = 0.2, dragSpeed = 10, solderSuckTime = 0.2,
    moveFeedTime = 15, conveyorBetweenModules = 3, airSpeed = 400, marginFactor = 1.1,
    pinTimeConfig = null
  } = params;

  // 1. 计算每块板的工时(s)
  const taktInfo = calculateDipTakt({
    boardQty, featureRows, insertBaseTime, fatigueRate, componentErrorRate,
    prepBaseTime, prepPerCompTime, inspectBaseTime, inspectPerCompTime,
    solderingType, solderCycle, panelCount, pinTimeConfig,
    spotTime, dragSpeed, solderSuckTime, moveFeedTime,
    selectiveModules, conveyorBetweenModules, airSpeed, marginFactor
  });

  // 2. 准备工站: 1 个辅助可负责, 也可由准备工位覆盖
  const prepStation = taktInfo.stationDetails.find(s => s.id === 'prep');
  const insertStation = taktInfo.stationDetails.find(s => s.id === 'insertion');
  const solderStation = taktInfo.stationDetails.find(s => s.id === 'soldering');
  const inspectStation = taktInfo.stationDetails.find(s => s.id === 'inspection');

  // 每块板各工站耗时 (考虑人数分摊)
  const boardsPerPanel = taktInfo.boardsPerPanel;
  const totalPanels = taktInfo.totalPanels;

  // 节拍(s/拼板 或 s/片): max 各工站
  const prepTakt = prepStation.workTime / Math.max(1, auxCount || 1) / BALANCE_FACTOR;
  const insertTakt = insertStation.workTime / Math.max(1, insertionCount) / BALANCE_FACTOR;
  const solderTaktPerPanel = solderStation.workTime / Math.max(1, lineCount);  // 设备是按线算
  const inspectTakt = inspectStation.workTime / Math.max(1, inspectCount) / BALANCE_FACTOR;

  // 系统节拍 = 上述最大
  const systemTakt = Math.max(prepTakt, insertTakt, solderTaktPerPanel, inspectTakt);
  // 实际: 系统产能(拼板/h) = 3600 / systemTakt
  const panelsPerHour = 3600 / systemTakt;
  // 实际每小时产板 = panelsPerHour * boardsPerPanel
  const boardsPerHour = panelsPerHour * boardsPerPanel;
  // 预计完成小时
  const estimatedHours = boardQty / boardsPerHour;

  return {
    estimatedHours,
    systemTakt,
    boardsPerHour,
    totalPanels,
    totalComponents: taktInfo.totalComponents,
    stationTakt: { prep: prepTakt, insertion: insertTakt, soldering: solderTaktPerPanel, inspection: inspectTakt },
    stationWork: { prep: prepStation.workTime, insertion: insertStation.workTime, soldering: solderStation.workTime, inspection: inspectStation.workTime }
  };
}

// ============================================================
// 2. 表格列定义
// ============================================================
const COLUMNS = [
  { key: 'orderNo',     label: '订单号',       type: 'text',   width: 130, pinned: true },
  { key: 'deliveryTime',label: '交期',         type: 'datetime',width: 130 },
  { key: 'date',        label: '日期',         type: 'date',   width: 110 },
  { key: 'shift',       label: '班次',         type: 'select', width: 70,  options: ['白班','夜班'] },
  { key: 'orderQty',    label: '订单数量',     type: 'number', width: 90 },
  { key: 'startTime',   label: '开始时间',     type: 'datetimeTime', width: 150 },
  { key: 'endTime',     label: '结束时间',     type: 'datetimeTime', width: 150 },
  { key: 'pendingQty',  label: '单规格待排种数',type: 'number', width: 130 },
  { key: 'splitQty',    label: '拆板数量',     type: 'number', width: 90 },
  { key: 'auxCount',    label: '辅助人数',     type: 'number', width: 90 },
  { key: 'insertCount', label: '人工插件人数', type: 'number', width: 110 },
  { key: 'inspectCount',label: '检查补焊人数', type: 'number', width: 110 },
  { key: 'solderType',  label: '产线类型',     type: 'select', width: 110, options: ['手焊','波峰焊','选择性波峰焊'] },
  { key: 'leadType',    label: '有铅/无铅',    type: 'select', width: 90,  options: ['有铅','无铅'] },
  { key: 'lineCount',   label: '产线数量',     type: 'number', width: 90 },
  { key: 'stopHours',   label: '停线时间(分)',  type: 'number', width: 100 },
  { key: 'estBase',     label: '预计基数',      type: 'select', width: 130, help: '预计小时按哪个数算:订单数量(默认) 或 实际生产数量', options: ['orderQty','actualQty'], optionLabels: ['订单数量','实际生产数量'] },
  { key: 'effectiveHours', label: '有效时长',  type: 'text',   width: 110, computed: true },
  { key: 'actualQty',   label: '实际生产数量', type: 'number', width: 110 },
  { key: 'estHours',    label: '预计小时',     type: 'text',   width: 100, computed: true, help: '由DIP节拍算法计算' },
  { key: 'flowDiff',    label: '误差',         type: 'text',   width: 90,  computed: true, colorized: true },
  { key: 'remark',      label: '备注',         type: 'text',   width: 180 },
  { key: 'operator',    label: '填写人',       type: 'select', width: 90,  options: [] },
  { key: 'smtProduceBaseName', label: '生产基地', type: 'text', width: 120 },
  { key: 'scheduleCat', label: '订单状态',     type: 'text',   width: 110, computed: true }
];

// 列名别名映射: 飞书/Excel 表格列名 → 我系统的列 key
const COLUMN_ALIASES = {
  '单板插件总器件数': 'pendingQty',
  '单板总器件数': 'pendingQty',
  '单规格待排种数': 'pendingQty',
  '待排种数': 'pendingQty',
  '器件数': 'pendingQty',
  '拼板数量': 'splitQty',
  '拆板数量': 'splitQty',
  '拼板': 'splitQty',
  '停线时间（分钟）': 'stopHours',
  '停线时间(分钟)': 'stopHours',
  '停线时间分钟': 'stopHours',
  '停线时间h': 'stopHours',
  '停线时间(分)': 'stopHours',
  '停线时间(h)': 'stopHours',
  '停线时间': 'stopHours',
  '有效耗时': 'effectiveHours',
  '有效时长': 'effectiveHours',
  '预计耗时': 'estHours',
  '预计小时': 'estHours',
  '预计完成时间': 'estHours',
  '误差': 'flowDiff',
  '流差': 'flowDiff',
  '订单状态': 'scheduleCat',
  '订单号': 'orderNo',
  '订单编号': 'orderNo',
  '日期': 'date',
  '班次': 'shift',
  '订单数量': 'orderQty',
  '辅助人数': 'auxCount',
  '人工插件人数': 'insertCount',
  '插件人数': 'insertCount',
  '检查补焊人数': 'inspectCount',
  '检测人数': 'inspectCount',
  '产线类型': 'solderType',
  '交期': 'deliveryTime',
  '产线数量': 'lineCount',
  '开始时间': 'startTime',
  '结束时间': 'endTime',
  '实际生产数量': 'actualQty',
  '实际产量': 'actualQty',
  '备注': 'remark',
  '填写人': 'operator',
  '操作员': 'operator',
  '录入人': 'operator',
  '有铅无铅': 'leadType',
  '有铅/无铅': 'leadType',
  '生产基地': 'smtProduceBaseName'
};

function matchColumn(headerName) {
  if (!headerName) return null;
  const h = String(headerName).trim();
  // 1. 完全匹配
  const exact = COLUMNS.find(c => c.label === h);
  if (exact) return exact;
  // 2. 别名匹配
  if (COLUMN_ALIASES[h]) {
    return COLUMNS.find(c => c.key === COLUMN_ALIASES[h]);
  }
  // 3. 包含匹配 (兜底)
  for (const c of COLUMNS) {
    if (h.includes(c.label) || c.label.includes(h)) return c;
  }
  return null;
}

// ============================================================
// 3. 工具函数
// ============================================================
// 把各种日期格式转成 YYYY-MM-DD
function normalizeDateString(v) {
  if (!v) return '';
  v = String(v).trim();
  // 已经是 YYYY-MM-DD
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(v)) return v;
  // 缺少年份: "08-16" / "8.16" → 自动补当前年份
  let m = v.match(/^(\d{1,2})[\/\-\.](\d{1,2})$/);
  if (m) return new Date().getFullYear() + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0');
  // YYYY/MM/DD 或 YYYY.MM.DD
  m = v.match(/^(\d{4})[\/\.](\d{1,2})[\/\.](\d{1,2})/);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  // 2026年8月7日 / 2026年8月7号
  m = v.match(/^(\d{4})年(\d{1,2})月(\d{1,2})[日号]?/);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  // 8/7/2026 (美式) 或 2026/8/7
  m = v.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (m) return m[3] + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0');
  // 已经是 Date 对象转过来的 ISO
  m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  return v;
}

function toDatetimeLocal(v) {
  if (!v) return '';
  v = String(v).trim();
  // 已经是标准格式
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return v;
  // YYYY-MM-DD HH:mm
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(v)) return v.replace(' ', 'T');
  // YYYY/MM/DD HH:mm
  if (/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/.test(v)) return v.replace(/\//g, '-').replace(' ', 'T');
  // MM-DD HH:mm (补当前年)
  if (/^\d{2}-\d{2} \d{2}:\d{2}$/.test(v)) {
    const year = new Date().getFullYear();
    return year + '-' + v.replace(' ', 'T');
  }
  return v;
}

function formatDeliveryTime(v) {
  if (!v) return '';
  const s = toDatetimeLocal(v);
  if (!s) return '';
  // 输出 MM-DD HH:mm
  return s.slice(5, 10) + ' ' + s.slice(11, 16);
}

// 甘特图时间格式化: 绝对时间(相对锚点的小时偏移) → "MM-DD HH:mm"
function ganttFmt(anchor, offsetH) {
  const d = new Date(anchor.getTime() + offsetH * 3600 * 1000);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return mm + '-' + dd + ' ' + hh + ':' + mi;
}

// ============ 班次与用餐配置 ============
// 白班 9:00-20:30 / 夜班 21:00-8:30; 每班用餐 2 次各 40 分钟
// 白班: 11:10-11:50, 17:10-17:50; 夜班: 23:10-23:50, 次日 5:10-5:50
const SHIFT_START_H = 9;   // 排产从白班 09:00 开始
const MEAL_BANDS = [       // 用餐带(小时, >24 表示次日)
  { sH: 11 + 10 / 60, eH: 11 + 50 / 60, label: '午餐' },
  { sH: 17 + 10 / 60, eH: 17 + 50 / 60, label: '晚餐' },
  { sH: 23 + 10 / 60, eH: 23 + 50 / 60, label: '夜餐' },
  { sH: 29 + 10 / 60, eH: 29 + 50 / 60, label: '早餐' }
];
const GAP_BANDS = [        // 班次交接间隔(非工作)
  { sH: 8.5, eH: 9, label: '班次交接' },
  { sH: 20.5, eH: 21, label: '班次交接' }
];
// 分钟级工作判定: 白班 9:00-20:30 / 夜班 21:00-次日8:30, 再减去各次用餐
const DAY_WORK = { s: 540, e: 1230 };                          // 9:00-20:30
const NIGHT_WORK = { s: 1260, e: 510 };                        // 21:00-次日8:30(跨日)
const MEAL_DAY = [{ s: 670, e: 710 }, { s: 1030, e: 1070 }];   // 11:10-11:50, 17:10-17:50
const MEAL_NIGHT = [{ s: 1390, e: 1430 }, { s: 310, e: 350 }]; // 23:10-23:50, 次日5:10-5:50
function isWorkMinute(mod) {
  const inDay = mod >= DAY_WORK.s && mod < DAY_WORK.e;
  const inNight = (mod >= NIGHT_WORK.s && mod < 1440) || (mod < NIGHT_WORK.e);
  if (!inDay && !inNight) return false;
  for (const m of MEAL_DAY) if (mod >= m.s && mod < m.e) return false;
  for (const m of MEAL_NIGHT) if (mod >= m.s && mod < m.e) return false;
  return true;
}

// ============ 高效工时推进 (O(1) 查找表, 替代逐分钟循环) ============
// 预计算每 24h 周期内的: 工作掩码 / 连续工作分钟数 / 连续休息分钟数 / 工作前缀和
// 使 addWorkHours / splitWorkSegments 由 O(分钟数) 优化为 O(段数), 排产提速数百倍
const WORK_MASK = new Uint8Array(1440);    // 每分钟是否工作
const WORK_RUN = new Int32Array(1440);     // 从 m 起连续工作分钟数 (跨天)
const REST_RUN = new Int32Array(1440);     // 从 m 起连续休息分钟数 (跨天)
const DAY_PREFIX = new Int32Array(1441);   // DAY_PREFIX[k] = 0..k-1 的工作分钟数
let TOTAL_WORK_PER_DAY = 0;
(function buildWorkTable() {
  for (let m = 0; m < 1440; m++) WORK_MASK[m] = isWorkMinute(m) ? 1 : 0;
  for (let m = 0; m < 1440; m++) DAY_PREFIX[m + 1] = DAY_PREFIX[m] + WORK_MASK[m];
  TOTAL_WORK_PER_DAY = DAY_PREFIX[1440];
  for (let m = 0; m < 1440; m++) {
    let cnt = 0, idx = m;
    while (WORK_MASK[idx % 1440] && cnt <= 2880) { cnt++; idx++; }
    WORK_RUN[m] = WORK_MASK[m] ? cnt : 0;
  }
  for (let m = 0; m < 1440; m++) {
    let cnt = 0, idx = m;
    while (!WORK_MASK[idx % 1440] && cnt <= 2880) { cnt++; idx++; }
    REST_RUN[m] = WORK_MASK[m] ? 0 : cnt;
  }
})();
// 从墙钟分钟 t0 推进 workMin 个有效工作分钟, 返回结束墙钟分钟 (O(1))
function addWorkMinutesFast(t0, workMin) {
  if (!isFinite(workMin) || workMin <= 0) return t0;
  // 截断异常大工时, 防止 day2=Infinity / 产线上限计算溢出 (与 splitWorkSegments 一致)
  if (workMin > 600000) workMin = 600000;
  const day = Math.floor(t0 / 1440);
  const m0 = ((t0 % 1440) + 1440) % 1440;
  const todayRemaining = TOTAL_WORK_PER_DAY - DAY_PREFIX[m0];
  if (workMin <= todayRemaining) {
    const target = DAY_PREFIX[m0] + workMin;
    let lo = m0, hi = 1440;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (DAY_PREFIX[mid] < target) lo = mid + 1; else hi = mid; }
    return day * 1440 + lo;
  }
  let remaining = workMin - todayRemaining;
  const fullDays = Math.floor(remaining / TOTAL_WORK_PER_DAY);
  remaining = remaining % TOTAL_WORK_PER_DAY;
  const day2 = day + 1 + fullDays;
  if (remaining === 0) return day2 * 1440;
  let lo = 0, hi = 1440;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (DAY_PREFIX[mid] < remaining) lo = mid + 1; else hi = mid; }
  return day2 * 1440 + lo;
}
// 从墙钟时间(相对锚点的小时)推进 workH 小时有效工时, 返回结束墙钟时间(小时)
function addWorkHours(startWallH, workH) {
  return addWorkMinutesFast(Math.round(startWallH * 60), Math.round(workH * 60)) / 60;
}
// 将一段有效工时按用餐/班次交接拆分为连续工作段 (O(段数))
function splitWorkSegments(startWallH, workH) {
  const segs = [];
  if (!isFinite(startWallH)) return segs;  // FIX: 防御 Infinity/NaN, 否则 t=NaN 导致 while 死循环卡死
  // 防御 workH 非有限或过大: 截断到一个合理上限, 避免无限循环/OOM
  if (!isFinite(workH) || workH <= 0) return segs;
  let workMin = Math.round(workH * 60);
  // 单次排产工时上限 10000h (60万分钟); 超出说明数据异常, 截断避免内存爆炸
  if (workMin > 600000) workMin = 600000;
  if (workMin <= 0) return segs;
  let t = Math.round(startWallH * 60);
  // 定位到第一个工作分钟
  let mod = ((t % 1440) + 1440) % 1440;
  if (!WORK_MASK[mod]) {
    t += REST_RUN[mod];
    mod = ((t % 1440) + 1440) % 1440;
  }
  while (workMin > 0) {
    const cm = ((t % 1440) + 1440) % 1440;
    const run = Math.min(WORK_RUN[cm], workMin);
    if (run > 0) {
      segs.push({ startH: t / 60, endH: (t + run) / 60 });
      workMin -= run;
      t += run;
    }
    if (workMin <= 0) break;
    // 跳过休息区
    const rmod = ((t % 1440) + 1440) % 1440;
    t += REST_RUN[rmod];
  }
  return segs;
}

// 产线有铅/无铅配置: 前5条有铅, 后5条无铅
const LINE_LEAD_TYPES = ['有铅','有铅','有铅','有铅','有铅','无铅','无铅','无铅','无铅','无铅'];

// 排产算法: 按"交期优先 + 预计时长"贪心分配到 totalLines 条产线
// 排产从白班 09:00 开始; 工时只按有效工作时间推进(扣除用餐与班次交接),
// 一个班做不完的订单自动交接给下一个班次继续完成。
// 返回 { jobs, anchor }:
//   anchor: 排产起点(今天 00:00)
//   jobs: [{ orderNo, hours, needLines, people, autoMultiLine, delivery, deliveryMs, line, startH, endH, overdue, noDelivery }]
// 自动加线: 当订单按当前线数排产会超交期时, 若产线/人力允许, 自动提高并行线数缩短工期。
function scheduleOrders(rows, totalLines = 10, maxPeople = 63, autoMultiLine = true, lineLeadTypes) {
  const anchor = new Date();
  anchor.setHours(0, 0, 0, 0);
  const now = Date.now();
  const nowH = (now - anchor.getTime()) / 3600000;
  const jobs = rows
    .filter(r => {
      if (safeNum(r.estHoursRaw) <= 0) return false;
      // 排除已完工订单 (有实际结束时间且已过当前时间), 避免占住产线把后续订单挤到深夜
      const et = r.endTime && String(r.endTime).trim();
      if (et) { const em = parseFullTime(et, r.date); if (em && now >= em) return false; }
      return true;
    })
    .map(r => {
      let delivery = r.deliveryTime ? toDatetimeLocal(r.deliveryTime) : '';
      let deliveryMs = delivery ? new Date(delivery).getTime() : null;
      // 没设交期但有生产日期: 以当天 23:59 为参考线
      if (deliveryMs == null && r.date) deliveryMs = new Date(r.date + 'T23:59').getTime();

      const startTime = r.startTime || '';
      const endTime = r.endTime || '';
      const hasStart = startTime.trim() !== '';
      const hasEnd = endTime.trim() !== '';
      const baseHours = Math.max(safeNum(r.estHoursRaw), 0.25);

      // 判断订单是否已完成（有实际结束时间且已过当前时间）
      let isCompleted = false;
      if (hasEnd) {
        const endMs = parseFullTime(endTime, r.date);
        if (endMs && now >= endMs) isCompleted = true;
      }

      // 进行中订单(只填开始时间、未填结束时间): 计算剩余工时 = 总工时 - 已过去时间。
      // 排产时只排剩余工作量, 且从当前时刻开始, 避免历史订单堆积占满产线。
      let remainingHours = null;
      if (hasStart && !hasEnd && !isCompleted) {
        const startMs = parseFullTime(startTime, r.date);
        if (startMs && now >= startMs) {
          const elapsedH = (now - startMs) / 3600000;
          remainingHours = Math.max(0.25, baseHours - elapsedH);
          // 已过时间超过预估工时不自动判定完工，只有填了endTime才算完工
        }
      }

      return {
        id: r.id,
        orderNo: r.orderNo || '(未填订单号)',
        date: r.date || '',
        startTime,
        endTime,
        hours: baseHours,
        remainingHours,
        needLines: Math.min(Math.max(Math.round(safeNum(r.lineCount)) || 1, 1), totalLines),
        insertCount: Math.max(safeNum(r.insertCount) || 1, 1),
        solderType: r.solderType || '',
        leadType: r.leadType || '无铅',
        remark: r.remark || '',
        delivery, deliveryMs,
        noDelivery: deliveryMs == null,
        isCompleted,
        splitFromId: r.splitFromId || null
      };
    });
  // 排序: 有交期的按交期升序, 无交期排最后; 同交期按预计时长降序
  jobs.sort((a, b) => {
    const ad = a.deliveryMs == null ? Infinity : a.deliveryMs;
    const bd = b.deliveryMs == null ? Infinity : b.deliveryMs;
    if (ad !== bd) return ad - bd;
    return b.hours - a.hours;
  });

  // 给定"延后订单集合", 生成一个排产方案:
  // 未延后的订单按交期顺序先排; 延后的订单排到最后(允许超时)
  function runSchedule(deferredSet) {
    const lineAvail = new Array(totalLines).fill(SHIFT_START_H);
    const peopleSlots = []; // 按实际工作段记录插件人数占用 { s, e, people }
    const orderList = jobs
      .filter(j => !deferredSet.has(j.id))
      .concat(jobs.filter(j => deferredSet.has(j.id)));
    const result = [];
    orderList.forEach(job => {
      // ---- 为当前订单在给定"并行线数"下计算一个可行排产方案 ----
      // 返回 { line, startH, endH, endMs, people }
      // enforce: 是否强制人数约束 (订单自身人力超限时无法约束, 只能按产线可用性排)
      function placeWith(needLines, hours, people, enforce = true) {
        // 如果订单有实际开始时间，约束最小开始时间（避免有未来开始时间的订单被排在过去）
        const startMs = job.startTime ? parseFullTime(job.startTime, job.date) : null;
        let minStart = Math.max(SHIFT_START_H, startMs ? (startMs - anchor.getTime()) / 3600000 : SHIFT_START_H);
        // 进行中订单(已开始未结束): 只排剩余工时, 必须从当前时刻之后开始, 不再画到红线左边
        if (job.remainingHours != null) minStart = Math.max(minStart, nowH);

        // 找最早可用的连续 needLines 条产线
        // 选线策略: 1) 优先 bestStart(最早可用) 最小; 2) bestStart 相等时, 优先选这组 lineAvail 极差小的区间 (减少"等最慢线"的水平空白)
        let bestStart = Infinity, bestLine = 0, bestGap = Infinity;
        for (let i = 0; i + needLines <= totalLines; i++) {
          // 有铅/无铅产线匹配: 跳过类型不匹配的区间
          if (lineLeadTypes && job.leadType) {
            var typeMatch = true;
            for (var lt = i; lt < i + needLines; lt++) {
              if (lineLeadTypes[lt] !== job.leadType) { typeMatch = false; break; }
            }
            if (!typeMatch) continue;
          }
          let s = minStart;
          let mx = -Infinity, mn = Infinity;
          for (let j = i; j < i + needLines; j++) {
            s = Math.max(s, lineAvail[j]);
            if (lineAvail[j] > mx) mx = lineAvail[j];
            if (lineAvail[j] < mn) mn = lineAvail[j];
          }
          const gap = mx - mn;
          if (s < bestStart || (s === bestStart && gap < bestGap)) {
            bestStart = s;
            bestLine = i;
            bestGap = gap;
          }
        }
        // 人数约束: 同一时刻所有产线在跑订单的插件人数总和不能超过 maxPeople,
        // 超限时把开始时间推迟到最早结束的重叠订单结束时刻, 反复迭代直到容纳
        let start = bestStart;
        let guard = 0;
        while (enforce && guard < 20000) {
          const segs = splitWorkSegments(start, hours);
          let maxUsed = 0;
          for (const seg of segs) {
            let used = 0;
            for (const slot of peopleSlots) {
              if (slot.s < seg.e && slot.e > seg.s) used += slot.people;
            }
            if (used > maxUsed) maxUsed = used;
          }
          if (maxUsed + people <= maxPeople) break;
          let next = Infinity;
          segs.forEach(seg => {
            for (const slot of peopleSlots) {
              if (slot.s < seg.e && slot.e > seg.s && slot.e < next) next = slot.e;
            }
          });
          if (next === Infinity || next <= start) break;
          start = next;
          guard++;
        }
        if (!isFinite(start)) return null;  // FIX: 找不到连续 needLines 条同类型产线时跳过, 避免向 splitWorkSegments 传 Infinity
        const endH = addWorkHours(start, hours);
        const endMs = anchor.getTime() + endH * 3600 * 1000;
        return { line: bestLine, startH: start, endH, endMs, people };
      }

      // 基础方案: 按订单配置的产线数 (订单自身人力超限时不施加人数约束, 仅按产线排)
      // 进行中订单用剩余工时排, 其余用完整工时
      const planHours = job.remainingHours != null ? job.remainingHours : job.hours;
      const basePeople = job.insertCount;
      const enforceBase = basePeople <= maxPeople;
      let best = placeWith(job.needLines, planHours, basePeople, enforceBase);
      let usedMultiLine = false;

      // 自动加线: 若按当前线数会超交期, 尝试 1..totalLines 条并行产线中
      // 完工最早且不超交期的方案 (产线有空闲 + 人力有空闲 才可能选中)
      if (autoMultiLine && best && enforceBase && !job.noDelivery && best.endMs > job.deliveryMs) {
        let improved = null;  // 能按期完成的加线方案 (取 endMs 最小)
        let fallback = null;  // 不能按期但比基础方案更早完工的加线方案 (取 endH 最小)
        for (let nl = 1; nl <= totalLines; nl++) {
          if (nl === job.needLines) continue;
          // 拆到 nl 条线并行: 每条线承担 1/nl 产量, 工期 = 计划工时 × 原线数 / nl
          const effHours = Math.max(planHours * job.needLines / nl, 0.25);
          // 每线人力需求 = 订单人力 / 原线数; 加线后总人力 = 每线人力 × nl
          const perLinePeople = Math.max(safeNum(job.insertCount) || 1, 1) / Math.max(job.needLines, 1);
          const nlPeople = Math.max(1, Math.round(perLinePeople * nl));
          // 人力有空闲才考虑加线
          if (nlPeople > maxPeople) continue;
          const cand = placeWith(nl, effHours, nlPeople, true);
          if (!cand) continue;  // FIX: 无可行产线窗口的加线方案直接跳过
          if (cand.endMs <= job.deliveryMs) {
            // 能按期: 选完工最早的
            if (!improved || cand.endMs < improved.endMs) improved = { ...cand, needLines: nl, hours: effHours };
          } else if (cand.endH < best.endH) {
            // 仍超期但更早: 作为兜底, 尽力缩短超期
            if (!fallback || cand.endH < fallback.endH) fallback = { ...cand, needLines: nl, hours: effHours };
          }
        }
        if (improved) { best = improved; usedMultiLine = improved.needLines > job.needLines; }
        else if (fallback) { best = fallback; usedMultiLine = fallback.needLines > job.needLines; }
      }

      // 若自动加线方案已确认, 用加线后的工时/线数; 否则用基础方案
      if (!best) {
        // placeWith 返回 null: 找不到可行产线窗口 (如 needLines 超过同类型产线数), 跳过产线占用但仍记录订单
        result.push({ ...job, line: 0, needLines: job.needLines, hours: planHours, baseHours: job.hours, people: basePeople, autoMultiLine: false, startH: nowH, endH: nowH, endMs: now, deferred: deferredSet.has(job.id), hardPriority: hardPriority.has(job.id), overdue: !job.noDelivery && now > job.deliveryMs });
        return;
      }
      const needLines = best.needLines || job.needLines;
      const hours = best.hours != null ? best.hours : planHours;
      const people = best.people != null ? best.people : basePeople;
      const { line: bestLine, startH: start, endH, endMs } = best;

      for (let j = bestLine; j < bestLine + needLines; j++) lineAvail[j] = endH;
      splitWorkSegments(start, hours).forEach(seg => {
        peopleSlots.push({ s: seg.startH, e: seg.endH, people });
      });
      result.push({
        ...job,
        line: bestLine,
        needLines,
        hours,
        baseHours: job.hours,
        people,
        autoMultiLine: usedMultiLine,
        startH: start,
        endH,
        deferred: deferredSet.has(job.id),
        hardPriority: hardPriority.has(job.id),
        overdue: !job.noDelivery && endMs > job.deliveryMs
      });
    });
    return result;
  }

  // 目标: 超时订单数最少 (Moore 算法思想)
  // 按交期逐个排入, 每轮把"逾期订单中预计时长最长的一单"延后, 重排;
  // 约束: 任何订单逾期不得超过 6 小时。
  // 若某延后订单将逾期超过 6h, 下一轮取消它的延后并强制优先(禁止再延后),
  // 让它回到交期顺序前端优先生产, 避免被其他订单无限挤后导致交期无限延长。
  const deferredSet = new Set();
  const hardPriority = new Set(); // 已到 6h 上限, 强制优先, 禁止再延后
  // 交期已过的订单从一开始就禁止 Moore 延后, 避免越延越久
  jobs.forEach(j => {
    if (j.deliveryMs && j.deliveryMs < now) hardPriority.add(j.id);
  });
  // 分裂子订单继承父订单的逾期优先级: 父订单已部分完工(actualQty>0)则子订单强制优先,
  // 避免 Moore 算法在交期到达前把剩余工作量延后到排产尾部
  const rowMap = new Map();
  rows.forEach(r => rowMap.set(r.id, r));
  jobs.forEach(j => {
    if (j.splitFromId) {
      const parent = rowMap.get(j.splitFromId);
      if (parent && safeNum(parent.actualQty) > 0) hardPriority.add(j.id);
    }
  });
  const MAX_OVERDUE_H = 6;
  const maxIter = jobs.length * 2 + 1;
  let plan = null;
  for (let iter = 0; iter < maxIter; iter++) {
    plan = runSchedule(deferredSet);

    // 1) 6h 上限: 延后订单若将逾期超过 6h → 取消延后, 强制优先
    let pulledBack = false;
    for (const j of plan) {
      if (j.deferred && j.overdue && j.endMs > j.deliveryMs + MAX_OVERDUE_H * 3600 * 1000) {
        deferredSet.delete(j.id);
        hardPriority.add(j.id);
        pulledBack = true;
      }
    }
    if (pulledBack) continue; // 重排, 被拉回的订单回到交期顺序优先生产

    // 2) Moore 步骤: 延后"逾期且未延后且允许延后"中预计时长最长的一单
    const overdueActive = plan.filter(j => j.overdue && !j.deferred && !hardPriority.has(j.id));
    if (overdueActive.length === 0) break;
    overdueActive.sort((a, b) => b.hours - a.hours);
    deferredSet.add(overdueActive[0].id);
  }
  // 后处理: 把"待排产(未填实际时间 或 有未来实际开始时间) 且计划开始时间已过当前时间"的订单
  // 挪到当前时刻之后。**只挪过时订单本身, 不连锁** -- 改前是 pushBy 整条线后移, 导致原本排好的订单
  // 被强行挤到后面, 产生"水平空白条"。改后保持其他订单原计划时间, 让产线更紧凑。
  //
  // FIX: 原实现按 j.line(起始产线) 分组各自维护 lineEnd, 对 needLines>1 的多产线订单
  // 只看起始产线、忽略其占用的 [line, line+needLines) 其它产线, 导致挪动后与跨线订单重叠。
  // 改为按每条产线维护 lineEnds, 挪动订单时检查它占用的所有产线, 都不重叠才落位。
  const lineEnds = new Array(totalLines).fill(0); // 每条产线已处理订单的最晚结束时间
  const ordered = plan.slice().sort((a, b) => a.startH - b.startH);
  for (const j of ordered) {
    const need = Math.max(1, j.needLines || 1);
    var startMs = j.startTime ? parseFullTime(j.startTime, j.date) : null;
    var isPending = (!j.startTime || !j.startTime.trim()) && (!j.endTime || !j.endTime.trim());
    var hasFutureStart = startMs && startMs > now;
    if ((isPending || hasFutureStart) && j.startH < nowH) {
      // 挪到 max(当前时刻, 该订单占用产线上最晚结束) 避免与已挪动订单重叠
      var maxEnd = nowH;
      for (let k = j.line; k < j.line + need && k < totalLines; k++) {
        if (lineEnds[k] > maxEnd) maxEnd = lineEnds[k];
      }
      j.startH = maxEnd;
      j.endH = addWorkHours(j.startH, j.hours);
    } else if ((isPending || hasFutureStart)) {
      // 非过时: 若与已落位订单(任一占用产线)重叠, 顺延到该产线最晚结束
      var maxEnd = 0;
      for (let k = j.line; k < j.line + need && k < totalLines; k++) {
        if (lineEnds[k] > maxEnd) maxEnd = lineEnds[k];
      }
      if (j.startH < maxEnd) {
        j.startH = maxEnd;
        j.endH = addWorkHours(j.startH, j.hours);
      }
    }
    // 把该订单占用产线的最晚结束更新为本订单结束时间
    for (let k = j.line; k < j.line + need && k < totalLines; k++) {
      if (j.endH > lineEnds[k]) lineEnds[k] = j.endH;
    }
  }
  // 顺延后重新计算逾期状态
  plan.forEach(j => {
    j.endMs = anchor.getTime() + j.endH * 3600 * 1000;
    j.overdue = !j.noDelivery && j.endMs > j.deliveryMs;
  });


  return { jobs: plan, anchor };
}

// 计算白班/夜班各自的并发插件人数峰值 (按排产结果逐分钟统计)
function shiftPeakPeople(jobs) {
  const result = { dayPeak: 0, nightPeak: 0 };
  if (!jobs || jobs.length === 0) return result;
  let totalH = Math.max.apply(null, jobs.map(j => j.endH)) + 1;
  // 防御异常大 endH: 单次排产时间窗上限 ~400 天 (9600h); 超出按上限截断, 避免分配超大数组 OOM
  if (!isFinite(totalH) || totalH > 9600) totalH = 9600;
  const totalDays = Math.max(1, Math.ceil(totalH / 24));
  const totalMin = totalDays * 1440;
  const usage = new Float64Array(totalMin);
  jobs.forEach(j => {
    const p = Math.max(safeNum(j.people) || safeNum(j.insertCount) || 1, 1);
    const segs = splitWorkSegments(j.startH, j.hours);
    segs.forEach(seg => {
      const sMin = Math.max(0, Math.round(seg.startH * 60));
      const eMin = Math.min(totalMin, Math.round(seg.endH * 60));
      for (let m = sMin; m < eMin; m++) usage[m] += p;
    });
  });
  for (let m = 0; m < totalMin; m++) {
    const mod = m % 1440;
    const inDay = mod >= 540 && mod < 1230;                 // 09:00-20:30
    const inNight = (mod >= 1260 && mod < 1440) || mod < 510; // 21:00-24:00 + 00:00-08:30
    if (inDay && usage[m] > result.dayPeak) result.dayPeak = usage[m];
    if (inNight && usage[m] > result.nightPeak) result.nightPeak = usage[m];
  }
  return result;
}

function timeToMinutes(t) {
  if (!t) return null;
  // 全角冒号 → 半角
  const s = String(t).replace(/[：]/g, ':').trim();
  // 兼容完整日期时间 (2026-08-16 11:25 / 2026-08-16T11:25): 提取时间部分
  let m = s.match(/[T ](\d{1,2}):(\d{2})$/);
  if (!m) m = s.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}
// 统一解析开始/结束时间 → 本地时间戳:
//   兼容 "2026-08-16 11:25" / "2026-08-16T11:25" (完整日期时间)
//   兼容 "08-16 11:25" / "08-16T11:25" (月-日 时间: 优先用 refDate 补年份, 否则补当前年份)
//   兼容 "11:25" (纯时间: 优先用 refDate 作为日期基准, 否则补"今天")
//   refDate: 订单生产日期 (YYYY-MM-DD), 确保纯时间/无年份时间落在订单自己的那天
//   手动按本地时区构造, 避免 new Date("YYYY-MM-DDTHH:mm") 被当成 UTC 的时区坑
function parseFullTime(t, refDate) {
  if (!t) return null;
  const s = String(t).trim().replace(/[：]/g, ':');
  if (!s) return null;
  // 从 refDate 提取 y/m/d 作为日期基准 (refDate 形如 "YYYY-MM-DD")
  let ry = null, rm = null, rd = null;
  if (refDate) {
    const dm = String(refDate).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (dm) { ry = +dm[1]; rm = +dm[2]; rd = +dm[3]; }
  }
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})/);
  if (m) {
    const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    return isNaN(d.getTime()) ? null : d.getTime();
  }
  // 无年份 "MM-DD HH:mm": 优先用 refDate 补年份, 否则补当前年份
  m = s.match(/^(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})/);
  if (m) {
    const yr = ry != null ? ry : new Date().getFullYear();
    const d = new Date(yr, +m[1] - 1, +m[2], +m[3], +m[4]);
    return isNaN(d.getTime()) ? null : d.getTime();
  }
  // 纯时间 "HH:mm": 优先用 refDate 作为日期基准, 否则补"今天"
  m = s.match(/^(\d{1,2}):(\d{2})/);
  if (m) {
    let d;
    if (ry != null && rm != null && rd != null) d = new Date(ry, rm - 1, rd, +m[1], +m[2]);
    else { const n = new Date(); d = new Date(n.getFullYear(), n.getMonth(), n.getDate(), +m[1], +m[2]); }
    return isNaN(d.getTime()) ? null : d.getTime();
  }
  return null;
}
// 开始/结束时间归一化: 完整日期时间 → "YYYY-MM-DD HH:mm"; 无年份 "MM-DD HH:mm" 补当前年份;
// 纯时间结合 refDate(订单生产日期 YYYY-MM-DD) 补成完整日期时间, 无 refDate 时原样保留(兼容旧数据)
function normalizeFullTime(v, refDate) {
  if (v == null) return '';
  const s = String(v).trim().replace(/[：]/g, ':');
  if (!s) return '';
  let ry = null, rm = null, rd = null;
  if (refDate) {
    const dm = String(refDate).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (dm) { ry = +dm[1]; rm = +dm[2]; rd = +dm[3]; }
  }
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})/);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0') + ' ' + m[4].padStart(2, '0') + ':' + m[5];
  m = s.match(/^(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})/);
  if (m) {
    const yr = ry != null ? ry : new Date().getFullYear();
    return yr + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0') + ' ' + m[3].padStart(2, '0') + ':' + m[4];
  }
  // 纯时间 "HH:mm": 结合 refDate 补成完整日期时间; 无 refDate 时原样保留
  m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (m && ry != null && rm != null && rd != null) {
    return ry + '-' + String(rm).padStart(2, '0') + '-' + String(rd).padStart(2, '0') + ' ' + m[1].padStart(2, '0') + ':' + m[2];
  }
  return s;
}
// 显示格式: "2026-08-16 11:25" → "08-16 11:25"; 纯时间原样显示
function formatFullTime(v) {
  if (!v) return '';
  const s = String(v).trim();
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})/);
  if (m) return m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5];
  return s;
}
// 用于 datetime-local 输入框: 统一转成 "YYYY-MM-DDTHH:mm" (无年份补当前年份, 纯时间补今天)
function toFullTimeInput(v) {
  if (!v) return '';
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})/);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0') + 'T' + m[4].padStart(2, '0') + ':' + m[5];
  m = s.match(/^(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})/);
  if (m) {
    const n = new Date();
    return n.getFullYear() + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0') + 'T' + m[3].padStart(2, '0') + ':' + m[4];
  }
  m = s.match(/^(\d{1,2}):(\d{2})/);
  if (m) {
    const n = new Date();
    return n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0') + 'T' + m[1].padStart(2, '0') + ':' + m[2];
  }
  return '';
}
function minutesToTime(min) {
  if (min == null) return '';
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}
function formatHours(h) {
  if (h == null || isNaN(h)) return '';
  // 输出 HH:MM:SS 格式 (时:分:秒)
  const totalSec = Math.round(h * 3600);
  const hh = Math.floor(totalSec / 3600);
  const mm = Math.floor((totalSec % 3600) / 60);
  const ss = totalSec % 60;
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
}
// CSV/TXT/TSV 文本 → 二维数组 (自动检测分隔符, 处理引号)
function parseCsvText(text) {
  const sep = text.indexOf('\t') > 0 ? '\t' : (text.split(',').length > text.split(';').length ? ',' : ';');
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  return lines.map(line => {
    const cells = [];
    let cur = '', inQuote = false;
    for (let k = 0; k < line.length; k++) {
      const ch = line[k];
      if (ch === '"') { inQuote = !inQuote; continue; }
      if (ch === sep && !inQuote) { cells.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    cells.push(cur.trim());
    return cells;
  });
}
function durationStr(startTime, endTime) {
  if (!startTime || !endTime) return '';
  let s = timeToMinutes(startTime);
  let e = timeToMinutes(endTime);
  if (s == null || e == null) return '';
  // 跨天处理
  if (e < s) e += 24 * 60;
  const totalMin = e - s;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return (h + ':' + String(m).padStart(2, '0') + ':00');
}
function effectiveHoursOf(row) {
  if (!row.startTime || !row.endTime) return '';
  let s = timeToMinutes(row.startTime);
  let e = timeToMinutes(row.endTime);
  if (s == null || e == null) return '';
  if (e < s) e += 24 * 60;
  const min = e - s - safeNum(row.stopHours);  // stopHours 单位: 分钟
  return min / 60;
}
// 有效耗时(小时, 小数) = 结束-开始-停线, 支持跨天
function effectiveHoursDecimal(row) {
  if (!row.startTime || !row.endTime) return null;
  let s = timeToMinutes(row.startTime);
  let e = timeToMinutes(row.endTime);
  if (s == null || e == null) return null;
  if (e < s) e += 24 * 60;
  const totalMin = e - s - safeNum(row.stopHours);  // stopHours 单位: 分钟
  return totalMin / 60;
}

function flowDiffOf(row) {
  // 流差(分钟) = 有效耗时(分钟) - 预计耗时(分钟)
  // 实际花得比预计多 → 正数(超时); 实际花得少 → 负数(提前)
  const eff = effectiveHoursDecimal(row);
  const est = row.estHoursRaw;
  if (eff == null || est == null) return null;
  return (eff - est) * 60;
}
function flowColor(diff) {
  if (diff == null) return 'flow-gray';
  // 误差 < -60分钟 → 提前(蓝);  > 60分钟 → 超时(红);  其他正常(黄)
  if (diff < -60) return 'flow-blue';
  if (diff > 60) return 'flow-red';
  return 'flow-yellow';
}
function scheduleCatOf(row) {
  var now = Date.now();
  var hasStart = row.startTime && String(row.startTime).trim() !== '';
  var hasEnd = row.endTime && String(row.endTime).trim() !== '';
  // 生产完成: 有结束时间且已过当前时刻
  if (hasEnd) {
    var endMs = parseFullTime(row.endTime, row.date);
    if (endMs && now >= endMs) return { label: '生产完成', cls: 'tag-done' };
  }
  // 逾期: 交期已过且未完工
  var deliveryMs = null;
  if (row.deliveryTime) {
    var delivery = toDatetimeLocal(row.deliveryTime);
    deliveryMs = delivery ? new Date(delivery).getTime() : null;
  }
  if (deliveryMs && deliveryMs < now) return { label: '逾期', cls: 'tag-overdue' };
  // 生产中: 有开始时间或结束时间在未来
  if (hasStart || hasEnd) return { label: '生产中', cls: 'tag-running' };
  // 待生产: 无开始时间
  return { label: '待生产', cls: 'tag-pending' };
}

// 根据"产线配置+BOM特征"重新计算单个订单的预计小时。
// 顶层纯函数, 供批量计算/导入/修改人数后自动重算复用。
function recalcRowHours(r) {
  // 没上传/没改过 BOM 的订单: fr_1 用 pendingQty, 其他行 = 0
  let fr = r.featureRows || DEFAULT_FEATURE_ROWS;
  const isDefaultBom = JSON.stringify(fr) === JSON.stringify(DEFAULT_FEATURE_ROWS);
  if (isDefaultBom) {
    const pending = safeNum(r.pendingQty);
    fr = fr.map(x => x.id === 'fr_1' ? { ...x, qty: pending > 0 ? pending : x.qty } : { ...x, qty: 0 });
  }
  // 自动选择计算基数: 有实际生产数量(>0)用实际, 否则用订单数量
  const useActual = r.actualQty && String(r.actualQty).trim() !== '' && safeNum(r.actualQty) > 0;
  const res = estimateHours({
    boardQty: (useActual ? safeNum(r.actualQty) : safeNum(r.orderQty)) || 1,
    lineCount: safeNum(r.lineCount) || 1,
    auxCount: safeNum(r.auxCount) || 1,
    insertionCount: safeNum(r.insertCount) || 1,
    inspectCount: safeNum(r.inspectCount) || 1,
    featureRows: fr,
    solderingType: r.solderType === '选择性波峰焊' ? 'selective' : 'wave',
    solderCycle: safeNum(r.solderCycle) || 20,
    prepBaseTime: safeNum(r.prepBaseTime),
    prepPerCompTime: safeNum(r.prepPerCompTime),
    insertBaseTime: safeNum(r.insertBaseTime),
    fatigueRate: safeNum(r.fatigueRate),
    componentErrorRate: safeNum(r.componentErrorRate),
    inspectBaseTime: safeNum(r.inspectBaseTime),
    inspectPerCompTime: safeNum(r.inspectPerCompTime),
    panelCount: safeNum(r.panelCount) || 1,
    pinTimeConfig: r.pinTimeConfig
  });
  // 预计小时 = 产能工时 + 停线工时 (停线时间字段单位: 分钟 → /60 转小时)
  const stopH = safeNum(r.stopHours) / 60;
  const finalHours = res.estimatedHours + stopH;
  return { ...r, estBase: useActual ? 'actualQty' : 'orderQty', estHoursRaw: finalHours, estHours: formatHours(finalHours), featureRows: fr };
}

// 根据一天中的分钟数判断班次 (白班 9:00-20:30 / 夜班 21:00-8:30)
function shiftFromMinutes(mod) {
  mod = ((mod % 1440) + 1440) % 1440;
  // 9:00-21:00 归白班 (含 20:30-21:00 交接段), 其余归夜班 (含 8:30-9:00 交接段)
  if (mod >= 540 && mod < 1260) return '白班';
  return '夜班';
}

// 自动判断班次: 优先用实际开始时间, 其次用排产 startH, 都没有则保留原值
function autoDetectShift(row, job, anchor) {
  // 1) 有实际开始时间: 按开始时间的小时分班次
  if (row.startTime && String(row.startTime).trim()) {
    const ms = parseFullTime(row.startTime, row.date);
    if (ms) {
      const d = new Date(ms);
      return shiftFromMinutes(d.getHours() * 60 + d.getMinutes());
    }
  }
  // 2) 无开始时间但有排产计划: 按 startH 推算实际时刻分班次
  if (job && typeof job.startH === 'number' && anchor) {
    const d = new Date(anchor.getTime() + job.startH * 3600000);
    return shiftFromMinutes(d.getHours() * 60 + d.getMinutes());
  }
  // 3) 都没有: 保留原值
  return row.shift || '白班';
}

// 根据目标单班工时自动反推建议人数 (参考以往"正常"订单的实际配置), 并重算预计小时。
// 返回新行 (含 lineCount/insertCount/auxCount/inspectCount + estHoursRaw/estHours)。
// 供"自动分配人数"按钮与"导入订单时自动分配"复用。
function allocatePeopleForRow(r, targetHours = 10.2) {
  let fr = r.featureRows || DEFAULT_FEATURE_ROWS;
  const isDefaultBom = JSON.stringify(fr) === JSON.stringify(DEFAULT_FEATURE_ROWS);
  if (isDefaultBom) {
    const pending = safeNum(r.pendingQty);
    fr = fr.map(x => x.id === 'fr_1' ? { ...x, qty: pending > 0 ? pending : x.qty } : { ...x, qty: 0 });
  }

  const useActual = r.actualQty && String(r.actualQty).trim() !== '' && safeNum(r.actualQty) > 0;
  const boardQty = (useActual ? safeNum(r.actualQty) : safeNum(r.orderQty)) || 1;
  const solderingType = r.solderType === '选择性波峰焊' ? 'selective' : 'wave';
  const panelCount = safeNum(r.panelCount) || 1;
  const totalComponents = (fr || []).reduce((s, x) => s + safeNum(x.qty), 0);
  const workload = boardQty * totalComponents;  // 总器件数(订单数 × 单板器件数)

  const calc = (lc, ins, aux, insp) => estimateHours({
    boardQty, lineCount: lc,
    auxCount: aux, insertionCount: ins, inspectCount: insp,
    featureRows: fr,
    solderingType,
    solderCycle: safeNum(r.solderCycle) || 20,
    prepBaseTime: safeNum(r.prepBaseTime),
    prepPerCompTime: safeNum(r.prepPerCompTime),
    insertBaseTime: safeNum(r.insertBaseTime),
    fatigueRate: safeNum(r.fatigueRate),
    componentErrorRate: safeNum(r.componentErrorRate),
    inspectBaseTime: safeNum(r.inspectBaseTime),
    inspectPerCompTime: safeNum(r.inspectPerCompTime),
    panelCount,
    selectiveModules: r.selectiveModules || null,
    spotTime: safeNum(r.spotTime) || 0.2,
    dragSpeed: safeNum(r.dragSpeed) || 10,
    solderSuckTime: safeNum(r.solderSuckTime) || 0.2,
    moveFeedTime: safeNum(r.moveFeedTime) || 15,
    conveyorBetweenModules: safeNum(r.conveyorBetweenModules) || 3,
    airSpeed: safeNum(r.airSpeed) || 400,
    marginFactor: safeNum(r.marginFactor) || 1.1
  });

  // 1. 按订单总器件数分档, 参考历史"正常"订单的实际配置
  let insertCount, auxCount, inspectCount;
  if (solderingType === 'selective') {
    // 选焊历史: 插件1人(71%)/2人(27%), 辅助0人(76%), 检查1人(89%)
    if (workload < 1200) { insertCount = 1; }
    else if (workload <= 2500) { insertCount = 2; }
    else { insertCount = 3; }
    auxCount = 0;
    inspectCount = insertCount >= 3 ? 2 : 1;
  } else {
    // 波峰焊历史: 插件4人(67%)/3人(18%)/5人(12%), 辅助0-1人, 检查2-3人
    if (workload < 1000) { insertCount = 3; }
    else if (workload <= 5000) { insertCount = 4; }
    else if (workload <= 10000) { insertCount = 5; }
    else { insertCount = 6; }
    auxCount = insertCount <= 3 ? 0 : (insertCount >= 6 ? 2 : 1);
    inspectCount = insertCount <= 4 ? 2 : 3;
  }

  // 2. 用分档配置计算基准工时
  let lineCount = 1;
  let res = calc(lineCount, insertCount, auxCount, inspectCount);
  let est = res.estimatedHours;

  // 3. 仅当基准工时超过目标工时, 才按比例加人/加线(避免过度加人导致全部提前)
  if (est > targetHours) {
    const maxPerLine = 7;
    const ratio = est / targetHours;  // 需要提速的倍数
    const newLineCount = Math.max(1, Math.ceil(ratio / maxPerLine));
    const perLine = Math.min(maxPerLine, Math.max(insertCount, Math.ceil(ratio / newLineCount)));
    const newInsert = perLine * newLineCount;
    const newAux = solderingType === 'selective'
      ? 0
      : (newInsert <= 3 ? 0 : (newInsert >= 6 ? 2 : 1));
    const newInspect = solderingType === 'selective'
      ? (newInsert >= 3 ? 2 : 1)
      : (newInsert <= 4 ? 2 : 3);
    lineCount = newLineCount;
    insertCount = newInsert;
    auxCount = newAux;
    inspectCount = newInspect;
    res = calc(lineCount, insertCount, auxCount, inspectCount);
    est = res.estimatedHours;
  }

  // 预计小时 = 产能工时 + 停线工时 (停线时间字段单位: 分钟 → /60 转小时)
  const stopH = safeNum(r.stopHours) / 60;
  const finalHours = est + stopH;
  return {
    ...r,
    lineCount,
    insertCount,
    auxCount,
    inspectCount,
    estBase: useActual ? 'actualQty' : 'orderQty',
    estHoursRaw: finalHours,
    estHours: formatHours(finalHours),
    featureRows: fr
  };
}

// 修改这些字段会直接影响预计小时: 行内编辑时自动重算 (甘特图随之更新)
const HOURS_FIELDS = ['auxCount', 'insertCount', 'inspectCount', 'lineCount', 'stopHours', 'estBase', 'actualQty', 'orderQty', 'solderType', 'solderCycle'];

// ============================================================
// 4. 数据初始化
// ============================================================
function newId() { return 'row_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7); }

function defaultRow() {
  var pc = (typeof window !== 'undefined' && window.DIP_PROCESS_CONFIG) || {};
  return {
    id: newId(),
    createdAt: Date.now(),   // 订单录入时间戳, 用于表格默认排序
    orderNo: 'ORD' + Date.now().toString().slice(-8),
    date: new Date().toISOString().slice(0, 10),
    shift: '白班',
    orderQty: 200,
    pendingQty: 20,
    splitQty: 1,
    auxCount: 1,
    insertCount: 3,
    inspectCount: 1,
    solderType: '波峰焊',
    leadType: '无铅',
    lineCount: 1,
    startTime: '',
    endTime: '',
    deliveryTime: '',
    stopHours: 0,
    actualQty: null,
    estBase: 'orderQty',     // 预计基数: 'orderQty'=订单数量, 'actualQty'=实际生产数量
    estHours: '',          // 预计小时
    estHoursRaw: null,     // 数值(小时)
    remark: '',
    operator: '',
    featureRows: JSON.parse(JSON.stringify(DEFAULT_FEATURE_ROWS)),
    insertBaseTime: pc.insertBaseTime != null ? pc.insertBaseTime : 5.89,
    fatigueRate: pc.fatigueRate != null ? pc.fatigueRate : 0.03,
    componentErrorRate: pc.componentErrorRate != null ? pc.componentErrorRate : 0.01,
    prepBaseTime: pc.prepBaseTime != null ? pc.prepBaseTime : 10,
    prepPerCompTime: pc.prepPerCompTime != null ? pc.prepPerCompTime : 0.3,
    inspectBaseTime: pc.inspectBaseTime != null ? pc.inspectBaseTime : 5,
    inspectPerCompTime: pc.inspectPerCompTime != null ? pc.inspectPerCompTime : 0.5,
    panelCount: 1,
    solderCycle: pc.solderCycle != null ? pc.solderCycle : 20,
    pinTimeConfig: pc.pinTimeConfig || null
  };
}

function loadRows() {
  try {
    const saved = localStorage.getItem('production_schedule_rows');
    if (saved) {
      const arr = JSON.parse(saved);
      if (Array.isArray(arr) && arr.length > 0) return arr;
    }
  } catch (e) {}
  // 演示数据（基于截图）
  return demoRows();
}

function demoRows() {
  const today = new Date();
  const dateStr = (offset = 0) => {
    const d = new Date(today);
    d.setDate(d.getDate() + offset);
    return d.toISOString().slice(0, 10);
  };
  const sampleFeatures = JSON.parse(JSON.stringify(DEFAULT_FEATURE_ROWS));
  const rows = [
    { orderNo: '2607283980', date: dateStr(-3), shift: '白班', orderQty: 250, pendingQty: 20, splitQty: 1, auxCount: 2, insertCount: 4, inspectCount: 1, lineCount: 1, startTime: '10:40', endTime: '14:00', deliveryTime: dateStr(-3)+'T20:00', stopHours: 0, actualQty: 240 },
    { orderNo: '2607305281', date: dateStr(-2), shift: '白班', orderQty: 200, pendingQty: 22, splitQty: 1, auxCount: 2, insertCount: 4, inspectCount: 1, lineCount: 1, startTime: '14:45', endTime: '16:30', deliveryTime: dateStr(-2)+'T20:00', stopHours: 0, actualQty: 200 },
    { orderNo: '2607241251', date: dateStr(-2), shift: '白班', orderQty: 500, pendingQty: 46, splitQty: 1, auxCount: 1, insertCount: 5, inspectCount: 1, lineCount: 1, startTime: '11:00', endTime: '19:04', deliveryTime: dateStr(-2)+'T20:00', stopHours: 0.13, actualQty: 400 },
    { orderNo: '2607171610', date: dateStr(-2), shift: '白班', orderQty: 500, pendingQty: 33, splitQty: 1, auxCount: 1, insertCount: 4, inspectCount: 1, lineCount: 1, startTime: '12:05', endTime: '19:03', deliveryTime: dateStr(-2)+'T20:00', stopHours: 0, actualQty: 400 },
    { orderNo: '026072861164', date: dateStr(-2), shift: '白班', orderQty: 500, pendingQty: 84, splitQty: 1, auxCount: 1, insertCount: 4, inspectCount: 1, lineCount: 1, startTime: '9:50', endTime: '20:16', deliveryTime: dateStr(-2)+'T20:00', stopHours: 0, actualQty: 384, remark: '都是插错元件，插件机器问题' },
    { orderNo: '2607180803', date: dateStr(-2), shift: '白班', orderQty: 300, pendingQty: 43, splitQty: 1, auxCount: 1, insertCount: 4, inspectCount: 1, lineCount: 1, startTime: '18:15', endTime: '20:18', deliveryTime: dateStr(-2)+'T20:00', stopHours: 0, actualQty: 130, remark: '蚂蚁数据填写错误，物料数量...' },
    { orderNo: '2606250517', date: dateStr(-1), shift: '白班', orderQty: 450, pendingQty: 102, splitQty: 2, auxCount: 2, insertCount: 5, inspectCount: 2, lineCount: 1, startTime: '9:30', endTime: '19:50', stopHours: 0, actualQty: 300 },
    { orderNo: '2607164919', date: dateStr(-1), shift: '白班', orderQty: 1500, pendingQty: 28, splitQty: 4, auxCount: 1, insertCount: 4, inspectCount: 1, lineCount: 1, startTime: '10:00', endTime: '13:30', stopHours: 0, actualQty: 350 },
    { orderNo: '2607285217', date: dateStr(-1), shift: '白班', orderQty: 100, pendingQty: 16, splitQty: 1, auxCount: 1, insertCount: 3, inspectCount: 1, lineCount: 1, startTime: '17:00', endTime: '19:30', stopHours: 0, actualQty: 100 },
    { orderNo: '2607162704', date: dateStr(0), shift: '夜班', orderQty: 1000, pendingQty: 23, splitQty: 1, auxCount: 3, insertCount: 3, inspectCount: 2, lineCount: 1, startTime: '9:10', endTime: '12:05', stopHours: 0, actualQty: 200 },
    { orderNo: '2607180016', date: dateStr(0), shift: '白班', orderQty: 1000, pendingQty: 23, splitQty: 1, auxCount: 3, insertCount: 3, inspectCount: 2, lineCount: 1, startTime: '12:50', endTime: '16:30', stopHours: 0, actualQty: 300, remark: '异常' }
  ];
  return rows.map(r => ({
    ...defaultRow(),
    ...r,
    id: newId(),
    featureRows: sampleFeatures,
    estHours: '',
    estHoursRaw: null
  }));
}

function saveRows(rows) {
  try { localStorage.setItem('production_schedule_rows', JSON.stringify(rows)); } catch (e) {}
}


// ============================================================
// 挂载到 window.DIP 命名空间 (组织清晰, 兼容全局调用)
// ============================================================
window.DIP = Object.assign({}, typeof BALANCE_FACTOR !== "undefined" ? { BALANCE_FACTOR } : {}, typeof LINE_LEAD_TYPES !== "undefined" ? { LINE_LEAD_TYPES } : {}, typeof PIN_TIME_DEFAULTS !== "undefined" ? { PIN_TIME_DEFAULTS } : {}, typeof PANEL_HANDLING_TIME !== "undefined" ? { PANEL_HANDLING_TIME } : {}, typeof SELECTIVE_SPOT_TIME !== "undefined" ? { SELECTIVE_SPOT_TIME } : {}, typeof SELECTIVE_DRAG_SPEED !== "undefined" ? { SELECTIVE_DRAG_SPEED } : {}, typeof SELECTIVE_SOLDER_SUCK_TIME !== "undefined" ? { SELECTIVE_SOLDER_SUCK_TIME } : {}, typeof SELECTIVE_CONVEYOR_TIME !== "undefined" ? { SELECTIVE_CONVEYOR_TIME } : {}, typeof SELECTIVE_MOVE_FEED_TIME !== "undefined" ? { SELECTIVE_MOVE_FEED_TIME } : {}, typeof SELECTIVE_AIR_SPEED !== "undefined" ? { SELECTIVE_AIR_SPEED } : {}, typeof SELECTIVE_MARGIN_FACTOR !== "undefined" ? { SELECTIVE_MARGIN_FACTOR } : {}, typeof COMPONENT_TYPES !== "undefined" ? { COMPONENT_TYPES } : {}, typeof COMPONENT_SPEED_MAP !== "undefined" ? { COMPONENT_SPEED_MAP } : {}, typeof STATIONS !== "undefined" ? { STATIONS } : {}, typeof pinCountOptions !== "undefined" ? { pinCountOptions } : {}, typeof DEFAULT_FEATURE_ROWS !== "undefined" ? { DEFAULT_FEATURE_ROWS } : {}, typeof computeFeatureTime !== "undefined" ? { computeFeatureTime } : {}, typeof safeNum !== "undefined" ? { safeNum } : {}, typeof safeInt !== "undefined" ? { safeInt } : {}, typeof clampMin !== "undefined" ? { clampMin } : {}, typeof fmt !== "undefined" ? { fmt } : {}, typeof calculateDipTakt !== "undefined" ? { calculateDipTakt } : {}, typeof estimateHours !== "undefined" ? { estimateHours } : {}, typeof COLUMNS !== "undefined" ? { COLUMNS } : {}, typeof COLUMN_ALIASES !== "undefined" ? { COLUMN_ALIASES } : {}, typeof matchColumn !== "undefined" ? { matchColumn } : {}, typeof normalizeDateString !== "undefined" ? { normalizeDateString } : {}, typeof toDatetimeLocal !== "undefined" ? { toDatetimeLocal } : {}, typeof formatDeliveryTime !== "undefined" ? { formatDeliveryTime } : {}, typeof ganttFmt !== "undefined" ? { ganttFmt } : {}, typeof SHIFT_START_H !== "undefined" ? { SHIFT_START_H } : {}, typeof MEAL_BANDS !== "undefined" ? { MEAL_BANDS } : {}, typeof GAP_BANDS !== "undefined" ? { GAP_BANDS } : {}, typeof DAY_WORK !== "undefined" ? { DAY_WORK } : {}, typeof NIGHT_WORK !== "undefined" ? { NIGHT_WORK } : {}, typeof MEAL_DAY !== "undefined" ? { MEAL_DAY } : {}, typeof MEAL_NIGHT !== "undefined" ? { MEAL_NIGHT } : {}, typeof isWorkMinute !== "undefined" ? { isWorkMinute } : {}, typeof addWorkHours !== "undefined" ? { addWorkHours } : {}, typeof splitWorkSegments !== "undefined" ? { splitWorkSegments } : {}, typeof scheduleOrders !== "undefined" ? { scheduleOrders } : {}, typeof shiftPeakPeople !== "undefined" ? { shiftPeakPeople } : {}, typeof timeToMinutes !== "undefined" ? { timeToMinutes } : {}, typeof parseFullTime !== "undefined" ? { parseFullTime } : {}, typeof normalizeFullTime !== "undefined" ? { normalizeFullTime } : {}, typeof formatFullTime !== "undefined" ? { formatFullTime } : {}, typeof toFullTimeInput !== "undefined" ? { toFullTimeInput } : {}, typeof minutesToTime !== "undefined" ? { minutesToTime } : {}, typeof formatHours !== "undefined" ? { formatHours } : {}, typeof parseCsvText !== "undefined" ? { parseCsvText } : {}, typeof durationStr !== "undefined" ? { durationStr } : {}, typeof effectiveHoursOf !== "undefined" ? { effectiveHoursOf } : {}, typeof effectiveHoursDecimal !== "undefined" ? { effectiveHoursDecimal } : {}, typeof flowDiffOf !== "undefined" ? { flowDiffOf } : {}, typeof flowColor !== "undefined" ? { flowColor } : {}, typeof scheduleCatOf !== "undefined" ? { scheduleCatOf } : {}, typeof recalcRowHours !== "undefined" ? { recalcRowHours } : {}, typeof shiftFromMinutes !== "undefined" ? { shiftFromMinutes } : {}, typeof autoDetectShift !== "undefined" ? { autoDetectShift } : {}, typeof allocatePeopleForRow !== "undefined" ? { allocatePeopleForRow } : {}, typeof HOURS_FIELDS !== "undefined" ? { HOURS_FIELDS } : {}, typeof newId !== "undefined" ? { newId } : {}, typeof defaultRow !== "undefined" ? { defaultRow } : {}, typeof loadRows !== "undefined" ? { loadRows } : {}, typeof demoRows !== "undefined" ? { demoRows } : {}, typeof saveRows !== "undefined" ? { saveRows } : {});
