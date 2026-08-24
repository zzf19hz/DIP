const fs = require("fs");
const f = "production-schedule.html";
let c = fs.readFileSync(f, "utf8");
const lines = c.split(/\r?\n/);
const nl = c.includes("\r\n") ? "\r\n" : "\n";

// Find the button className line (the one with filterOverdue and bg-red-100)
var clsLine = -1;
for (var i = 1800; i < 1900; i++) {
  if (lines[i] && lines[i].indexOf("bg-red-100") >= 0) { clsLine = i; break; }
}
if (clsLine < 0) { console.error("className line not found"); process.exit(1); }
console.log("className at " + (clsLine + 1) + ": " + lines[clsLine].trim().substring(0, 60));

// The next line should be title, but it is missing. Insert title and closing line.
lines.splice(clsLine + 1, 0,
  "          title: " + String.fromCharCode(39) + "\u53EA\u663E\u793A\u903E\u671F(\u8D85\u65F6)\u8BA2\u5355" + String.fromCharCode(39),
  "        }, filterOverdue ? " + String.fromCharCode(39) + "\u903E\u671F \u2713" + String.fromCharCode(39) + " : " + String.fromCharCode(39) + "\u903E\u671F" + String.fromCharCode(39) + "),"
);
console.log("Inserted title + closing at " + (clsLine + 2));

fs.writeFileSync(f, lines.join(nl), "utf8");
console.log("Fixed: button title and closing added");
