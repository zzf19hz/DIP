const fs = require("fs");
const f = "production-schedule.html";
let c = fs.readFileSync(f, "utf8");
const lines = c.split(/\r?\n/);
const nl = c.includes("\r\n") ? "\r\n" : "\n";

// Line 1819 (0-indexed 1818) is the wrong line
// It should be "        )," to close the 班次 div
var wrongIdx = -1;
for (var i = 0; i < lines.length; i++) {
  if (lines[i] && lines[i].includes("filterOverdue ?") && lines[i].includes("逾期") && !lines[i].includes("bg-red")) {
    // Check if this is the wrong one (before the button createElement)
    // The wrong one is right after a line that is just ")"
    if (lines[i-1] && lines[i-1].trim() === ")") {
      wrongIdx = i;
      break;
    }
  }
}
if (wrongIdx < 0) { console.error("wrong line not found"); process.exit(1); }

console.log("Wrong line at " + (wrongIdx + 1) + ": " + lines[wrongIdx].trim());
lines[wrongIdx] = "        ),";
console.log("Fixed to: " + lines[wrongIdx]);

fs.writeFileSync(f, lines.join(nl), "utf8");
console.log("Fixed");
