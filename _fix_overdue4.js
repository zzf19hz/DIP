const fs = require("fs");
const f = "production-schedule.html";
let c = fs.readFileSync(f, "utf8");
const lines = c.split(/\r?\n/);
const nl = c.includes("\r\n") ? "\r\n" : "\n";

// Find the button block: lines with setFilterOverdue
var btnLines = [];
for (var i = 0; i < lines.length; i++) {
  if (lines[i] && lines[i].includes("setFilterOverdue(prev")) {
    // Find start (React.createElement('button')
    for (var j = i; j >= i - 5; j--) {
      if (lines[j] && lines[j].includes("React.createElement(" + String.fromCharCode(39) + "button" + String.fromCharCode(39))) {
        btnLines = [j, i + 2]; // from button createElement to the line after title (which has the closing )
        // Actually find the end: the line with "逾期'),"
        for (var k = i; k < i + 5; k++) {
          if (lines[k] && lines[k].includes("逾期")) {
            btnLines = [j, k + 1];
            break;
          }
        }
        break;
      }
    }
    break;
  }
}
if (btnLines.length === 0) { console.error("button block not found"); process.exit(1); }
console.log("Button block: lines " + (btnLines[0]+1) + " to " + btnLines[1]);

// Extract the button lines
var btnBlock = lines.slice(btnLines[0], btnLines[1]);

// Remove them
lines.splice(btnLines[0], btnLines[1] - btnLines[0]);
console.log("Removed " + (btnLines[1] - btnLines[0]) + " lines");

// Now find the label closing: '屏蔽手焊' followed by ),
var labelClose = -1;
for (var i = btnLines[0]; i < btnLines[0] + 10; i++) {
  if (lines[i] && lines[i].includes("屏蔽手焊")) {
    // The next line should be ),
    if (lines[i+1] && lines[i+1].trim() === ")," ) {
      labelClose = i + 1;
      break;
    }
  }
}
if (labelClose < 0) { console.error("label close not found"); process.exit(1); }
console.log("Label close at line " + (labelClose + 1) + ": " + lines[labelClose].trim());

// Insert button block after label close
lines.splice(labelClose + 1, 0, ...btnBlock);
console.log("Inserted after label close");

fs.writeFileSync(f, lines.join(nl), "utf8");
console.log("Done");
