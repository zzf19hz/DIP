const fs = require("fs");
const f = "production-schedule.html";
let c = fs.readFileSync(f, "utf8");
const lines = c.split(/\r?\n/);
const nl = c.includes("\r\n") ? "\r\n" : "\n";

// 1. Add filterOverdue state after filterSolderType
const stIdx = lines.findIndex(l => l.includes("const [filterSolderType, setFilterSolderType]"));
if (stIdx < 0) { console.error("filterSolderType state not found"); process.exit(1); }
lines.splice(stIdx + 1, 0,
  "  const [filterOverdue, setFilterOverdue] = useState(false);  // 筛选逾期订单"
);
console.log("State added at " + (stIdx + 2));

// 2. Add localStorage persist after filterSolderType persist
const persistIdx = lines.findIndex(l => l.includes("localStorage.setItem(\"dip_filterSolderType\""));
if (persistIdx < 0) { console.error("filterSolderType persist not found"); process.exit(1); }
lines.splice(persistIdx + 1, 0,
  "  useEffect(() => { try { localStorage.setItem(\"dip_filterOverdue\", filterOverdue ? \"1\" : \"0\"); } catch(e) {} }, [filterOverdue]);"
);
console.log("Persist added at " + (persistIdx + 2));

// 3. Add filter in filteredRows useMemo
const filterIdx = lines.findIndex(l => l.includes("if (filterSolderType && r.solderType !== filterSolderType) return false;"));
if (filterIdx < 0) { console.error("filteredRows filter not found"); process.exit(1); }
lines.splice(filterIdx + 1, 0,
  "      if (filterOverdue) { var fd = flowDiffOf(r); if (fd == null || fd <= 60) return false; }"
);
console.log("Filter logic added at " + (filterIdx + 2));

// 4. Add filterOverdue to filteredRows deps
const depsIdx = lines.findIndex(l => l.includes("[visibleRows, searchKey, filterShift, filterSolderType]"));
if (depsIdx < 0) { console.error("filteredRows deps not found"); process.exit(1); }
lines[depsIdx] = lines[depsIdx].replace("filterSolderType]", "filterSolderType, filterOverdue]");
console.log("Deps updated at " + (depsIdx + 1));

// 5. Add toggle button in toolbar after the solderType select
const toolbarIdx = lines.findIndex(l => l.includes("'选择性波峰焊'}, '选择性波峰焊'") || l.includes("'选择性波峰焊')"));
// Find the closing of the solderType select div
const solderEndIdx = lines.findIndex((l, i) => i > 1815 && l.trim() === "),");
if (solderEndIdx < 0) { console.error("solderType select end not found"); process.exit(1); }
lines.splice(solderEndIdx + 1, 0,
  "        ),",
  "        React.createElement('button', {",
  "          onClick: () => setFilterOverdue(prev => !prev),",
  "          className: 'px-2 py-1 border rounded text-xs ' + (filterOverdue ? 'bg-red-100 text-red-700 border-red-300' : 'text-slate-600 hover:bg-slate-50'),",
  "          title: '只显示逾期(超时)订单'",
  "        }, filterOverdue ? '逾期 ✓' : '逾期')"
);
console.log("Toolbar button added at " + (solderEndIdx + 2));

fs.writeFileSync(f, lines.join(nl), "utf8");
console.log("All changes applied");
