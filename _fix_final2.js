const fs = require("fs");
const f = "production-schedule.html";
let c = fs.readFileSync(f, "utf8");
const lines = c.split(/\r?\n/);
const nl = c.includes("\r\n") ? "\r\n" : "\n";

// Find the button onClick line (unique: setFilterOverdue(prev)
var onClickLine = -1;
for (var i = 1800; i < 1900; i++) {
  if (lines[i] && lines[i].indexOf("setFilterOverdue(prev") >= 0) { onClickLine = i; break; }
}
if (onClickLine < 0) { console.error("onClick not found"); process.exit(1); }

// Go back to find React.createElement button
var btnStart = onClickLine;
for (var i = onClickLine - 1; i >= onClickLine - 5; i--) {
  if (lines[i] && lines[i].indexOf("createElement") >= 0 && lines[i].indexOf("button") >= 0) { btnStart = i; break; }
}

// Go forward to find the closing line (filterOverdue ? ... : ...)
var btnEnd = -1;
for (var i = onClickLine; i < onClickLine + 10; i++) {
  if (lines[i] && lines[i].indexOf("filterOverdue ?") >= 0) { btnEnd = i; break; }
}
if (btnEnd < 0) { console.error("btnEnd not found"); process.exit(1); }

// Find the label close ),  after btnEnd
var closeLine = -1;
for (var i = btnEnd; i < btnEnd + 5; i++) {
  if (lines[i] && lines[i].trim() === "),") { closeLine = i; break; }
}
if (closeLine < 0) { console.error("close not found"); process.exit(1); }

console.log("btnStart=" + (btnStart+1) + " btnEnd=" + (btnEnd+1) + " closeLine=" + (closeLine+1));
console.log("btnStart: " + lines[btnStart].trim().substring(0, 50));
console.log("closeLine: " + lines[closeLine].trim());

// Extract button block (btnStart to btnEnd inclusive)
var btnBlock = lines.slice(btnStart, btnEnd + 1);

// Remove button block AND the close line
lines.splice(btnStart, closeLine - btnStart + 1);

// Insert ), at btnStart position (where button was, now empty)
lines.splice(btnStart, 0, "        ),");

// Insert button block after ),
lines.splice(btnStart + 1, 0, ...btnBlock);

fs.writeFileSync(f, lines.join(nl), "utf8");
console.log("Fixed: button outside label");
