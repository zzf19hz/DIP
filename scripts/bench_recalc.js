// 实测 recalcRowHours (每行节拍计算) 耗时
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const target = path.join(__dirname, '..', 'js', 'dip-core.js');
const src = fs.readFileSync(target, 'utf8');
global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const sandbox = { localStorage: global.localStorage, console, Date, Math, Number, String, Array, Object, JSON, parseFloat, parseInt, isNaN, Set, Map, Infinity, RegExp, Uint8Array, Int32Array, Int16Array, Uint16Array };
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'dip-core.js' });

const recalcRowHours = sandbox.recalcRowHours || (sandbox.DIP && sandbox.DIP.recalcRowHours);
const DEFAULT_FEATURE_ROWS = sandbox.DEFAULT_FEATURE_ROWS;

function genRow(i) {
  const d = new Date();
  d.setDate(d.getDate() + (i % 7));
  return {
    id: 'r' + i, orderNo: 'ORD' + i, date: d.toISOString().slice(0, 10), shift: '白班',
    orderQty: 100 + (i * 37) % 900, pendingQty: 10 + (i * 13) % 80, splitQty: 1,
    auxCount: 1 + (i % 3), insertCount: 2 + (i % 5), inspectCount: 1 + (i % 2),
    lineCount: 1, solderType: (i % 3 === 0) ? '选择性波峰焊' : '波峰焊',
    stopHours: 0, estBase: 'orderQty', actualQty: null, estHoursRaw: 0, featureRows: DEFAULT_FEATURE_ROWS
  };
}

console.log('=== recalcRowHours (单行节拍计算) 耗时实测 ===\n');
for (const n of [20, 50, 100, 200, 400, 1000]) {
  const rows = Array.from({ length: n }, (_, i) => genRow(i));
  const t0 = Date.now();
  rows.forEach(r => recalcRowHours(r));
  const dt = Date.now() - t0;
  console.log('N=' + String(n).padStart(5) + ' rows -> ' + String(dt).padStart(6) + ' ms  (' + (dt / n).toFixed(2) + ' ms/row)');
}
