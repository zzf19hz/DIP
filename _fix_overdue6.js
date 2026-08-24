const fs = require("fs");
const f = "production-schedule.html";
let c = fs.readFileSync(f, "utf8");

// The problematic pattern: button inside label
// Replace it with: button after label
var q = String.fromCharCode(39);
var old = "          " + q + "\u5C4F\u853D\u624B\u7126" + q + "\r\n        React.createElement(" + q + "button" + q + ", {\r\n          onClick: () => setFilterOverdue(prev => !prev),\r\n          className: " + q + "px-2 py-1 border rounded text-xs " + q + " + (filterOverdue ? " + q + "bg-red-100 text-red-700 border-red-300" + q + " : " + q + "text-slate-600 hover:bg-slate-50" + q + "),\r\n          title: " + q + "\u53EA\u663E\u793A\u903E\u671F(\u8D85\u65F6)\u8BA2\u5355" + q + "\r\n        }, filterOverdue ? " + q + "\u903E\u671F \u2713" + q + " : " + q + "\u903E\u671F" + q + "),\r\n        ),";

var repl = "          " + q + "\u5C4F\u853D\u624B\u7126" + q + "\r\n        ),\r\n        React.createElement(" + q + "button" + q + ", {\r\n          onClick: () => setFilterOverdue(prev => !prev),\r\n          className: " + q + "px-2 py-1 border rounded text-xs " + q + " + (filterOverdue ? " + q + "bg-red-100 text-red-700 border-red-300" + q + " : " + q + "text-slate-600 hover:bg-slate-50" + q + "),\r\n          title: " + q + "\u53EA\u663E\u793A\u903E\u671F(\u8D85\u65F6)\u8BA2\u5355" + q + "\r\n        }, filterOverdue ? " + q + "\u903E\u671F \u2713" + q + " : " + q + "\u903E\u671F" + q + "),";

if (!c.includes(old)) {
  // Try with LF
  old = old.replace(/\r\n/g, "\n");
  repl = repl.replace(/\r\n/g, "\n");
  if (!c.includes(old)) { console.error("PATTERN NOT FOUND"); process.exit(1); }
}

c = c.replace(old, repl);
fs.writeFileSync(f, c, "utf8");
console.log("Fixed: button moved outside label");
