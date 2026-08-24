const fs = require("fs");
const f = "production-schedule.html";
let c = fs.readFileSync(f, "utf8");
const lines = c.split(/\r?\n/);
const nl = c.includes("\r\n") ? "\r\n" : "\n";

// Find the label with 屏蔽手焊 (line ~1829) and its children
var labelLine = -1;
for (var i = 1800; i < 1860; i++) {
  if (lines[i] && lines[i].includes("React.createElement(" + String.fromCharCode(39) + "label" + String.fromCharCode(39)) && lines[i].includes("cursor-pointer")) {
    labelLine = i;
    break;
  }
}
if (labelLine < 0) { console.error("label not found"); process.exit(1); }
console.log("Label at line " + (labelLine + 1));

// The label should have: input, then '屏蔽手焊', then ),
// But currently it has: input, '屏蔽手焊', button, ),
// Fix: change to: input, '屏蔽手焊', ), then button outside

// Find '屏蔽手焊' line
var shouHuoLine = -1;
for (var i = labelLine; i < labelLine + 15; i++) {
  if (lines[i] && lines[i].includes("\u5C4F\u853D\u624B\u7126")) { shouHuoLine = i; break; }
}
if (shouHuoLine < 0) { console.error("屏蔽手焊 not found"); process.exit(1); }

// Find the button createElement line after 屏蔽手焊
var btnLine = -1;
for (var i = shouHuoLine; i < shouHuoLine + 10; i++) {
  if (lines[i] && lines[i].includes("button") && lines[i].includes("React.createElement")) { btnLine = i; break; }
}
if (btnLine < 0) { console.error("button not found"); process.exit(1); }

// Find the ),  line after the button (label close)
var closeLine = -1;
for (var i = btnLine; i < btnLine + 10; i++) {
  if (lines[i] && lines[i].trim() === "),") { closeLine = i; break; }
}
if (closeLine < 0) { console.error("label close not found"); process.exit(1); }

console.log("屏蔽手焊 at " + (shouHuoLine + 1) + ", button at " + (btnLine + 1) + ", close at " + (closeLine + 1));

// Extract the button block (btnLine to closeLine-1)
var btnBlock = lines.slice(btnLine, closeLine);

// Remove button block and the close line
lines.splice(btnLine, closeLine - btnLine + 1);

// Insert ), after 屏蔽手焊 (at shouHuoLine + 1, which is where btnLine was)
lines.splice(shouHuoLine + 1, 0, "        ),");

// Insert button block after the ),
lines.splice(shouHuoLine + 2, 0, ...btnBlock);

fs.writeFileSync(f, lines.join(nl), "utf8");
console.log("Fixed: button moved outside label");
