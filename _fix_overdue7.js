const fs = require("fs");
const f = "production-schedule.html";
let c = fs.readFileSync(f, "utf8");
const lines = c.split(/\r?\n/);
const nl = c.includes("\r\n") ? "\r\n" : "\n";

// Find line with setFilterOverdue
var overdueLine = -1;
for (var i = 0; i < lines.length; i++) {
  if (lines[i] && lines[i].includes("setFilterOverdue")) { overdueLine = i; break; }
}
if (overdueLine < 0) { console.error("setFilterOverdue not found"); process.exit(1); }

// Find button start: go backwards to find React.createElement('button'
var btnStart = overdueLine;
for (var i = overdueLine; i >= overdueLine - 5; i--) {
  if (lines[i] && lines[i].includes("button")) { btnStart = i; break; }
}
// Find button end: the line after the one containing "逾期" 
var btnEnd = -1;
for (var i = overdueLine; i < overdueLine + 10; i++) {
  if (lines[i] && lines[i].indexOf("\u903E\u671F") >= 0) { btnEnd = i + 1; break; }
}
if (btnEnd < 0) { 
  // Try without unicode - search for the pattern "}, filterOverdue ?"
  for (var i = overdueLine; i < overdueLine + 10; i++) {
    if (lines[i] && lines[i].includes("filterOverdue ?")) { btnEnd = i + 1; break; }
  }
}
if (btnEnd < 0) { console.error("button end not found"); process.exit(1); }

console.log("Button: lines " + (btnStart+1) + " to " + btnEnd + " (" + (btnEnd - btnStart) + " lines)");

// The line after button end should be ")," (label close)
var labelClose = btnEnd;
console.log("Label close: " + lines[labelClose]);

// Swap: label close goes first, then button
var btnBlock = lines.splice(btnStart, btnEnd - btnStart);
// Now labelClose line shifted
lines.splice(btnStart, 0, btnBlock[btnBlock.length - 1]); // move the ")," up
// Remove the last element from btnBlock (it was the ")," that we moved)
btnBlock.pop();
// Insert remaining button block after
lines.splice(btnStart + 1, 0, ...btnBlock);

fs.writeFileSync(f, lines.join(nl), "utf8");
console.log("Fixed: button and label-close swapped");
