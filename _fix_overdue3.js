const fs = require("fs");
const f = "production-schedule.html";
let c = fs.readFileSync(f, "utf8");
const lines = c.split(/\r?\n/);
const nl = c.includes("\r\n") ? "\r\n" : "\n";

// Find and remove the 5 button lines that are inside the label
var btnStart = -1;
for (var i = 1830; i < 1845; i++) {
  if (lines[i] && lines[i].includes("setFilterOverdue")) {
    // Find the start of the button createElement
    for (var j = i; j >= i - 5; j--) {
      if (lines[j] && lines[j].includes("React.createElement('button'")) {
        btnStart = j;
        break;
      }
    }
    break;
  }
}
if (btnStart < 0) { console.error("button not found inside label"); process.exit(1); }

// Remove 5 lines (the button block)
var removed = lines.splice(btnStart, 5);
console.log("Removed button from inside label at line " + (btnStart + 1));

// Now find the label closing ),  and insert after it
// The label closing is the line with '屏蔽手焊' followed by ),
var labelEnd = -1;
for (var i = btnStart; i < btnStart + 20; i++) {
  if (lines[i] && lines[i].includes("屏蔽手焊")) {
    labelEnd = i + 1; // the ), after 屏蔽手焊
    break;
  }
}
if (labelEnd < 0) { console.error("label end not found"); process.exit(1); }

lines.splice(labelEnd, 0,
  "        React.createElement('button', {",
  "          onClick: () => setFilterOverdue(prev => !prev),",
  "          className: 'px-2 py-1 border rounded text-xs ' + (filterOverdue ? 'bg-red-100 text-red-700 border-red-300' : 'text-slate-600 hover:bg-slate-50'),",
  "          title: '只显示逾期(超时)订单'",
  "        }, filterOverdue ? '逾期 ✓' : '逾期'),"
);
console.log("Button inserted after label at line " + (labelEnd + 1));

fs.writeFileSync(f, lines.join(nl), "utf8");
console.log("Fixed");
