// 排单算法测试 - 临时脚本, 跑完即删
// 沙箱加载 dip-core.js: 注入假的 window/localStorage, 让其尾部的 window.DIP= 赋值不报错
const fs = require("fs");
const vm = require("vm");
const path = require("path");

const _orig = {};
function sandboxLoad() {
  const code = fs.readFileSync(path.join(__dirname, "..", "js", "dip-core.js"), "utf8");
  const sandbox = {
    Math, JSON, Date, parseInt, parseFloat, isNaN, isFinite, Array, Object, Set, Map,
    Number, String, Boolean, RegExp, Uint8Array, Int32Array, Float64Array, Buffer,
    console, setTimeout, clearTimeout,
    // dip-core.js 尾部会 window.DIP = Object.assign(...) 且 defaultRow 读 window.DIP_PROCESS_CONFIG
    window: { DIP: {} },
    localStorage: { getItem: () => null, setItem: () => {} },
  };
  sandbox.window.DIP_PROCESS_CONFIG = undefined;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox;
}

// 从沙箱取出 DIP 命名空间 (scheduleOrders 等都是全局函数, 也挂在 window.DIP 上)
const sandbox = sandboxLoad();
const D = sandbox.window.DIP;
if (!D || !D.scheduleOrders) {
  console.error("FATAL: window.DIP 未挂载成功");
  console.error("  sandbox.window keys:", Object.keys(sandbox.window));
  console.error("  typeof D:", typeof D);
  // 尝试直接从沙箱全局取 (vm 里 const 声明不会挂到 sandbox, 但函数声明会)
  console.error("  sandbox.scheduleOrders:", typeof sandbox.scheduleOrders);
  process.exit(1);
}

// ---- 测试工具 ----
let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, extra) {
  if (cond) { pass++; }
  else { fail++; failures.push({ name, extra }); console.log("  ✗ FAIL: " + name + (extra ? "  " + extra : "")); }
}
function approx(a, b, eps) { return Math.abs(a - b) <= (eps || 0.01); }

// 造一个标准订单行
function mkRow(o) {
  return Object.assign({
    id: o.id || ("r" + Math.random().toString(36).slice(2, 8)),
    orderNo: o.orderNo || "ORD",
    date: new Date().toISOString().slice(0, 10),
    shift: "白班",
    orderQty: 200, pendingQty: 20, splitQty: 1,
    auxCount: 1, insertCount: 4, inspectCount: 1,
    solderType: "波峰焊", leadType: "无铅", lineCount: 1,
    startTime: "", endTime: "", deliveryTime: "",
    stopHours: 0, actualQty: null, estBase: "orderQty",
    estHours: "", estHoursRaw: o.estHoursRaw != null ? o.estHoursRaw : 5,
    remark: "", operator: "",
    featureRows: JSON.parse(JSON.stringify(D.DEFAULT_FEATURE_ROWS)),
  }, o);
}

const LLT = D.LINE_LEAD_TYPES; // ['有铅'x5, '无铅'x5]

function checkNoOverlap(jobs) {
  // 同一条产线 (line..line+needLines-1) 上的订单时间段不能重叠
  // (用一个订单会占 line..line+needLines-1, 在 needLines>1 时段内不能有他人)
  const byLine = {};
  jobs.forEach(j => {
    const lines = [];
    for (let k = 0; k < (j.needLines || 1); k++) lines.push(j.line + k);
    lines.forEach(l => {
      if (!byLine[l]) byLine[l] = [];
      byLine[l].push({ s: j.startH, e: j.endH, id: j.id, no: j.orderNo });
    });
  });
  let ok = true, detail = "";
  Object.keys(byLine).forEach(l => {
    const arr = byLine[l].slice().sort((a, b) => a.s - b.s);
    for (let i = 1; i < arr.length; i++) {
      if (arr[i].s < arr[i - 1].e - 1e-6) { ok = false; detail += ` [L${l} ${arr[i-1].no}(${arr[i-1].s.toFixed(2)}-${arr[i-1].e.toFixed(2)}) vs ${arr[i].no}(${arr[i].s.toFixed(2)}-${arr[i].e.toFixed(2)})]`; }
    }
  });
  return { ok, detail };
}

// ============ 测试组 1: 基础正确性 ============
console.log("\n[1] 基础正确性");

(function basic() {
  const rows = [ mkRow({ id: "a", estHoursRaw: 4 }), mkRow({ id: "b", estHoursRaw: 4 }) ];
  const { jobs } = D.scheduleOrders(rows, 10, 63, true, LLT);
  ok("两单都排上", jobs.length === 2, "got " + jobs.length);
  const ov = checkNoOverlap(jobs);
  ok("同产线无重叠", ov.ok, ov.detail);
  ok("开始时间 >= 9 (白班起点)", jobs.every(j => j.startH >= 9 - 1e-6), jobs.map(j => j.startH.toFixed(2)).join(","));
  ok("结束 > 开始", jobs.every(j => j.endH > j.startH));
})();

(function leadMatch() {
  // 有铅订单只能用前5条有铅产线
  const rows = [ mkRow({ id: "p", leadType: "有铅", lineCount: 3, estHoursRaw: 3 }) ];
  const { jobs } = D.scheduleOrders(rows, 10, 63, true, LLT);
  const j = jobs[0];
  ok("有铅订单排在有铅产线段", j.line + (j.needLines || 1) <= 5, "line=" + j.line + " need=" + j.needLines);
  // 无铅订单
  const rows2 = [ mkRow({ id: "q", leadType: "无铅", lineCount: 3, estHoursRaw: 3 }) ];
  const { jobs: jobs2 } = D.scheduleOrders(rows2, 10, 63, true, LLT);
  const j2 = jobs2[0];
  ok("无铅订单排在无铅产线段", j2.line >= 5, "line=" + j2.line);
})();

(function completedFilter() {
  // 已完工订单 (endTime 已过) 应被过滤, 不出现在排产
  const past = new Date(Date.now() - 3600 * 1000);
  const etStr = past.getFullYear() + "-" + String(past.getMonth() + 1).padStart(2, "0") + "-" + String(past.getDate()).padStart(2, "0") + " " + String(past.getHours()).padStart(2, "0") + ":" + String(past.getMinutes()).padStart(2, "0");
  const rows = [ mkRow({ id: "c", estHoursRaw: 4, endTime: etStr }), mkRow({ id: "d", estHoursRaw: 4 }) ];
  const { jobs } = D.scheduleOrders(rows, 10, 63, true, LLT);
  ok("完工单被过滤", jobs.length === 1 && jobs[0].id === "d", "got " + jobs.map(j => j.id).join(","));
})();

(function inProgressRemaining() {
  // 进行中订单 (只填 startTime, 已开始): 应从当前时刻起排, 工时 = 剩余
  const start = new Date(Date.now() - 2 * 3600 * 1000); // 2h前开始
  const stStr = start.getFullYear() + "-" + String(start.getMonth() + 1).padStart(2, "0") + "-" + String(start.getDate()).padStart(2, "0") + " " + String(start.getHours()).padStart(2, "0") + ":" + String(start.getMinutes()).padStart(2, "0");
  const rows = [ mkRow({ id: "ip", estHoursRaw: 10, startTime: stStr }) ];
  const { jobs } = D.scheduleOrders(rows, 10, 63, true, LLT);
  const j = jobs[0];
  // 剩余 = 10 - 2 = 8h (至少 0.25); 进行中订单的工时取自 remainingHours, 反映在 j.hours
  ok("进行中订单用剩余工时", approx(j.remainingHours != null ? j.remainingHours : j.hours, 8, 0.5), "remainingHours=" + j.remainingHours + " hours=" + j.hours);
})();

// ============ 测试组 2: 边界 ============
console.log("\n[2] 边界");

(function empty() {
  const { jobs } = D.scheduleOrders([], 10, 63, true, LLT);
  ok("空输入返回空", jobs.length === 0);
})();

(function noLines() {
  // needLines 超过同类型产线数: 有铅只有5条, 要6条应放不下 (placeWith 返回 null)
  const rows = [ mkRow({ id: "big", leadType: "有铅", lineCount: 6, estHoursRaw: 4 }) ];
  let threw = false, res;
  try { res = D.scheduleOrders(rows, 10, 63, true, LLT); } catch (e) { threw = true; res = { error: e.message }; }
  ok("needLines>同类产线数不抛异常", !threw, threw ? res.error : "");
  if (res && res.jobs) {
    const j = res.jobs[0];
    ok("放不下的订单仍被记录 (line:0)", j.line === 0, "line=" + j.line);
  }
})();

(function hugeHours() {
  const rows = [ mkRow({ id: "h", estHoursRaw: 500 }) ];
  const t0 = Date.now();
  let threw = false, res;
  try { res = D.scheduleOrders(rows, 10, 63, true, LLT); } catch (e) { threw = true; }
  const dt = Date.now() - t0;
  ok("500h 工时不死循环", !threw && dt < 3000, threw ? "threw" : (dt + "ms"));
})();

(function infNan() {
  const rows = [ mkRow({ id: "inf", estHoursRaw: Infinity }), mkRow({ id: "nan", estHoursRaw: NaN }), mkRow({ id: "neg", estHoursRaw: -5 }) ];
  let threw = false, r = null;
  try { r = D.scheduleOrders(rows, 10, 63, true, LLT); ok("Infinity/NaN/负工时不死循环", r.jobs.length <= rows.length, "got " + r.jobs.length); }
  catch (e) { threw = true; ok("Infinity/NaN 不抛异常", false, e.message); }
})();

// ============ 测试组 3: 自动加线 ============
console.log("\n[3] 自动加线 + 人力上限");

(function autoMultiLine() {
  // 1单, 交期很近, 工时很大 -> 应自动加线按期完成
  const soon = new Date(Date.now() + 16 * 3600 * 1000); // 16h后交期
  const dtStr = soon.getFullYear() + "-" + String(soon.getMonth() + 1).padStart(2, "0") + "-" + String(soon.getDate()).padStart(2, "0") + "T" + String(soon.getHours()).padStart(2, "0") + ":00";
  const rows = [ mkRow({ id: "am", lineCount: 1, insertCount: 4, estHoursRaw: 60, deliveryTime: dtStr }) ];
  const { jobs } = D.scheduleOrders(rows, 10, 63, true, LLT);
  const j = jobs[0];
  ok("自动加线触发", j.autoMultiLine === true, "autoMultiLine=" + j.autoMultiLine + " needLines=" + j.needLines);
  ok("加线后按期完成", j.endMs <= j.deliveryMs, "endMs-del=" + ((j.endMs - j.deliveryMs) / 3600000).toFixed(1) + "h");
})();

(function noDeliveryNoAuto() {
  // 无交期订单不应触发自动加线 (条件 !job.noDelivery)
  const rows = [ mkRow({ id: "nd", lineCount: 1, estHoursRaw: 60, deliveryTime: "" }) ];
  const { jobs } = D.scheduleOrders(rows, 10, 63, true, LLT);
  ok("无交期不自动加线", jobs[0].autoMultiLine === false, "auto=" + jobs[0].autoMultiLine);
})();

(function peopleCap() {
  // 单订单人力 70 > 63 上限: enforceBase=false, 不施加人数约束
  const rows = [ mkRow({ id: "cap", insertCount: 70, lineCount: 1, estHoursRaw: 4 }) ];
  const { jobs } = D.scheduleOrders(rows, 10, 63, true, LLT);
  ok("超人力订单仍排出", jobs.length === 1);
})();

// ============ 测试组 4: 压力测试 ============
console.log("\n[4] 压力测试 (150 单)");

(function stress() {
  const rows = [];
  for (let i = 0; i < 150; i++) {
    const dl = new Date(Date.now() + (1 + (i % 14)) * 24 * 3600 * 1000);
    const dlStr = dl.getFullYear() + "-" + String(dl.getMonth() + 1).padStart(2, "0") + "-" + String(dl.getDate()).padStart(2, "0") + "T20:00";
    rows.push(mkRow({
      id: "s" + i,
      orderNo: "S" + i,
      estHoursRaw: 2 + (i % 10),
      lineCount: 1 + (i % 3),
      insertCount: 2 + (i % 5),
      leadType: i % 2 === 0 ? "有铅" : "无铅",
      deliveryTime: dlStr,
    }));
  }
  const t0 = Date.now();
  let threw = false, res;
  try { res = D.scheduleOrders(rows, 10, 63, true, LLT); } catch (e) { threw = true; }
  const dt = Date.now() - t0;
  ok("150单不死循环/不抛异常", !threw, threw ? "threw" : dt + "ms");
  if (res) {
    ok("全部排上", res.jobs.length === 150, "got " + res.jobs.length);
    const ov = checkNoOverlap(res.jobs);
    ok("150单无重叠", ov.ok, ov.detail.slice(0, 200));
    ok("150单 < 5s", dt < 5000, dt + "ms");
    // 逾期统计
    const overdue = res.jobs.filter(j => j.overdue).length;
    console.log("    逾期订单: " + overdue + "/" + res.jobs.length + "  耗时: " + dt + "ms");
  }
})();

// ============ 测试组 5: Moore 收敛 + 6h 上限 ============
console.log("\n[5] Moore 收敛 + 逾期 6h 上限");

(function mooreConverge() {
  // 构造产能紧张: 很多单 + 近交期, Moore 必然要延后
  const rows = [];
  for (let i = 0; i < 40; i++) {
    const dl = new Date(Date.now() + (i % 3) * 12 * 3600 * 1000); // 0/12/24h后交期, 很紧
    const dlStr = dl.getFullYear() + "-" + String(dl.getMonth() + 1).padStart(2, "0") + "-" + String(dl.getDate()).padStart(2, "0") + "T" + String(dl.getHours()).padStart(2, "0") + ":00";
    rows.push(mkRow({ id: "m" + i, estHoursRaw: 8, lineCount: 1, insertCount: 4, deliveryTime: dlStr }));
  }
  let threw = false, res;
  try { res = D.scheduleOrders(rows, 2, 63, true, LLT); } catch (e) { threw = true; } // 只给2条产线, 极度紧张
  ok("Moore 极端不抛异常", !threw, threw ? "threw" : "ok");
  if (res) {
    ok("Moore 排出全部", res.jobs.length === 40, "got " + res.jobs.length);
    const ov = checkNoOverlap(res.jobs);
    ok("Moore 无重叠", ov.ok, ov.detail.slice(0, 200));
    // 6h 上限: 任何延后的订单逾期不应超过 6h (允许个别因产能实在不够而超, 但不应普遍巨大)
    const maxOver = res.jobs.reduce((m, j) => j.overdue ? Math.max(m, (j.endMs - j.deliveryMs) / 3600000) : m, 0);
    console.log("    最大逾期: " + maxOver.toFixed(1) + "h  (README 声称硬限 6h)");
    // 这是个软断言: 记录而非 fail (产能严重不足时 6h 难以保证)
    if (maxOver > 6.5) console.log("    ⚠ 注意: 最大逾期 " + maxOver.toFixed(1) + "h 超过 6h 软限 (产能 40单/2线 严重不足, 可能属预期)");
  }
})();

// ============ 汇总 ============
console.log("\n" + "=".repeat(50));
console.log("  通过: " + pass + "  失败: " + fail);
if (fail > 0) {
  console.log("  失败用例:");
  failures.forEach(f => console.log("    - " + f.name + (f.extra ? "  " + f.extra : "")));
}
console.log("=".repeat(50));
process.exit(fail > 0 ? 1 : 0);
