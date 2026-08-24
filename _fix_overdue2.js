const fs = require("fs");
const f = "production-schedule.html";
let c = fs.readFileSync(f, "utf8");
const lines = c.split(/\r?\n/);
const nl = c.includes("\r\n") ? "\r\n" : "\n";

// Remove the wrongly inserted lines (1820-1825, 0-indexed 1819-1824)
// Find the duplicate "),"
var dupIdx = -1;
for (var i = 1818; i < 1830; i++) {
  if (lines[i] && lines[i].trim() === ")," && lines[i+1] && lines[i+1].trim() === "),") {
    dupIdx = i;
    break;
  }
}
if (dupIdx < 0) { console.error("duplicate not found"); process.exit(1); }
// Remove the duplicate line and the button block (6 lines)
lines.splice(dupIdx, 6);
console.log("Removed wrong insert at " + (dupIdx + 1));

// Now find the correct insertion point: after the 产线 select div closing "),"
// and before the 屏蔽手焊 label
var labelIdx = lines.findIndex(function(l, i) { return i > 1820 && l.includes("屏蔽手焊"); });
if (labelIdx < 0) { console.error("label not found"); process.exit(1); }

// Insert before the label
lines.splice(labelIdx, 0,
  "        React.createElement('button', {",
  "          onClick: () => setFilterOverdue(prev => !prev),",
  "          className: 'px-2 py-1 border rounded text-xs ' + (filterOverdue ? 'bg-red-100 text-red-700 border-red-300' : 'text-slate-600 hover:bg-slate-50'),",
  "          title: '只显示逾期(超时)订单'",
  "        }, filterOverdue ? '逾期 ✓' : '逾期'),"
);
console.log("Button inserted at " + (labelIdx + 1));

fs.writeFileSync(f, lines.join(nl), "utf8");
console.log("Fixed");
