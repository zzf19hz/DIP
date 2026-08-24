const fs = require("fs");
const f = "production-schedule.html";
let c = fs.readFileSync(f, "utf8");
const lines = c.split(/\r?\n/);
const nl = c.includes("\r\n") ? "\r\n" : "\n";

// Lines 1837-1841 (0-indexed 1836-1840) are the button inside the label
// Need to move them to after line 1842 (0-indexed 1841, the ")," that closes the label)

// Find the button block
var btnStart = -1;
for (var i = 0; i < lines.length; i++) {
  if (lines[i] && lines[i].includes("setFilterOverdue(prev")) {
    for (var j = i; j >= i - 5; j--) {
      if (lines[j] && lines[j].trim().startsWith("React.createElement(") && lines[j].includes("button")) {
        btnStart = j;
        break;
      }
    }
    break;
  }
}
if (btnStart < 0) { console.error("button start not found"); process.exit(1); }

// Find button end (line with 逾期 ✓ or 逾期)
var btnEnd = -1;
for (var i = btnStart; i < btnStart + 10; i++) {
  if (lines[i] && lines[i].includes("逾期")) { btnEnd = i + 1; break; }
}
if (btnEnd < 0) { console.error("button end not found"); process.exit(1); }

console.log("Button: lines " + (btnStart+1) + "-" + btnEnd);

// Extract button block
var btnBlock = lines.splice(btnStart, btnEnd - btnStart);

// Find the label close (the "),  after 屏蔽手焊)
var labelClose = -1;
for (var i = btnStart; i < btnStart + 10; i++) {
  if (lines[i] && lines[i].includes("屏蔽手焊") && lines[i+1] && lines[i+1].trim() === ")," ) {
    labelClose = i + 1;
    break;
  }
}
if (labelClose < 0) { console.error("label close not found"); process.exit(1); }

console.log("Label close at line " + (labelClose + 1));

// Insert button after label close
lines.splice(labelClose + 1, 0, ...btnBlock);

fs.writeFileSync(f, lines.join(nl), "utf8");
console.log("Fixed: button moved after label");
