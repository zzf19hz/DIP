// 拆分脚本: 把 production-schedule.html 中的纯逻辑(第1-4区)提取到 js/dip-core.js,
// 并从 HTML 中移除该段, 替换为 <script src="js/dip-core.js"></script>
// 用法: node scripts/split-logic.js
const fs = require('fs');
const path = require('path');

const htmlPath = path.join(__dirname, '..', 'production-schedule.html');
const outPath = path.join(__dirname, '..', 'js', 'dip-core.js');
const html = fs.readFileSync(htmlPath, 'utf8');
const lines = html.split('\n');

// 定位 <script> 标签 (主内联脚本)
const scriptStart = lines.findIndex(l => l.trim().startsWith('<script'));
if (scriptStart < 0) { console.error('未找到 <script> 标签'); process.exit(1); }

// 第1区开始
const sec1Line = lines.findIndex((l, i) => i > scriptStart && l.includes('1. DIP 节拍算法'));
if (sec1Line < 0) { console.error('未找到 第1区 起始'); process.exit(1); }
const logicStart = sec1Line - 1; // 包含 ==== 分隔线

// 第5区开始
const sec5Line = lines.findIndex((l, i) => i > logicStart && l.includes('5. UI 组件'));
if (sec5Line < 0) { console.error('未找到 第5区 起始'); process.exit(1); }
const logicEnd = sec5Line - 2; // 第4区结束

console.log('逻辑区范围: line ' + (logicStart + 1) + ' ~ line ' + (logicEnd + 1) + ' (' + (logicEnd - logicStart + 1) + ' 行)');

// 提取逻辑区 → 写入 dip-core.js
const logicLines = lines.slice(logicStart, logicEnd + 1);
const names = [];
logicLines.forEach(l => {
  let m = l.match(/^function\s+(\w+)/);
  if (m) { names.push(m[1]); return; }
  m = l.match(/^const\s+(\w+)/);
  if (m) names.push(m[1]);
  m = l.match(/^let\s+(\w+)/);
  if (m) names.push(m[1]);
});

const header = '// ============================================================\n' +
  '// DIP 排产系统 - 核心逻辑层 (dip-core.js)\n' +
  '// 由 scripts/split-logic.js 从 production-schedule.html 自动拆分生成\n' +
  '// 包含: DIP节拍算法 / 表格列定义 / 工具函数 / 排产算法 / 数据初始化\n' +
  '// 所有函数保持全局可见(兼容组件调用), 同时挂载到 window.DIP 命名空间\n' +
  '// ============================================================\n\n';

const footer = '\n// ============================================================\n' +
  '// 挂载到 window.DIP 命名空间 (组织清晰, 兼容全局调用)\n' +
  '// ============================================================\n' +
  'window.DIP = Object.assign({}, ' +
  names.map(n => 'typeof ' + n + ' !== "undefined" ? { ' + n + ' } : {}').join(', ') +
  ');\n';

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, header + logicLines.join('\n') + '\n' + footer, 'utf8');
console.log('已写入: ' + outPath);

// 修改 HTML: 移除逻辑区, 插入 script 引用
// 删除 logicStart..logicEnd (含行), 在 <script> 之后插入引用
const newLines = [];
for (let i = 0; i < lines.length; i++) {
  if (i >= logicStart && i <= logicEnd) {
    continue; // 跳过逻辑区
  }
  newLines.push(lines[i]);
}
// 在 scriptStart 之后插入 <script src="js/dip-core.js"></script>
// 注意: scriptStart 在删除逻辑区后索引不变(因为 logicStart > scriptStart)
const insertAt = scriptStart + 1;
newLines.splice(insertAt, 0, '  <script src="js/dip-core.js"></script>');

fs.writeFileSync(htmlPath, newLines.join('\n'), 'utf8');
console.log('已修改: ' + htmlPath);
console.log('在 line ' + (scriptStart + 1) + ' 后插入了 <script src="js/dip-core.js">');
console.log('导出的顶层符号: ' + ([...new Set(names)].join(', ') || '(无)'));
