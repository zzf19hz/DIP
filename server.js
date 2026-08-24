const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const ws = require("./ws-server.js");

const PORT = parseInt(process.argv[2]) || 8765;
const ROOT = __dirname;
const DB_FILE = path.join(ROOT, "data", "server-data.json");

// ---- JSON file storage (replaces SQLite) ----
// ---- 备份目录 ----
const BACKUP_DIR = path.join(ROOT, "data", "backups");
const MAX_BACKUPS = 20; // 保留最近 20 个备份

async function loadDB() {
  try {
    const raw = await fs.promises.readFile(DB_FILE, "utf8");
    const db = JSON.parse(raw);
    return { orders: db.orders || [], schedule: db.schedule || null, remoteFetchConfig: db.remoteFetchConfig || {}, processConfig: db.processConfig || {}, operators: db.operators || [], importLog: db.importLog || [], lineLeadTypes: db.lineLeadTypes || [], rev: db.rev || 0 };
  } catch (e) {
    // 主文件损坏: 尝试从最近备份恢复
    var backup = _latestBackup();
    if (backup) {
      console.error("[DB] Main file corrupted, restoring from backup: " + backup);
      try {
        var raw = await fs.promises.readFile(backup, "utf8");
        var db = JSON.parse(raw);
        // 恢复后立即用原子写覆盖损坏的主文件
        await saveDB(db);
        return { orders: db.orders || [], schedule: db.schedule || null, remoteFetchConfig: db.remoteFetchConfig || {}, processConfig: db.processConfig || {}, operators: db.operators || [], importLog: db.importLog || [], lineLeadTypes: db.lineLeadTypes || [], rev: db.rev || 0 };
      } catch (e2) {
        console.error("[DB] Backup also corrupted: " + e2.message);
      }
    } else {
      console.error("[DB] Main file corrupted, no backup available: " + e.message);
    }
    return { orders: [], schedule: null, remoteFetchConfig: {}, processConfig: {}, operators: [], importLog: [], lineLeadTypes: [], rev: 0 };
  }
}

// 原子写: 先写临时文件, 再 rename 覆盖主文件
// 防止写入中途断电/崩溃导致主文件损坏
async function saveDB(db) {
  const dir = path.dirname(DB_FILE);
  if (!fs.existsSync(dir)) await fs.promises.mkdir(dir, { recursive: true });
  var json = JSON.stringify(db);

  // 1. 先备份当前主文件 (如果存在且非空)
  try {
    if (fs.existsSync(DB_FILE)) {
      var stat = await fs.promises.stat(DB_FILE);
      if (stat.size > 10) {
        // 毫秒级时间戳: 同一秒内多次写入也会生成独立备份名, 避免互相覆盖
        var ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 23);
        var bakPath = path.join(BACKUP_DIR, "server-data-" + ts + ".json");
        if (!fs.existsSync(BACKUP_DIR)) await fs.promises.mkdir(BACKUP_DIR, { recursive: true });
        await fs.promises.copyFile(DB_FILE, bakPath);
        await _cleanOldBackups();
      }
    }
  } catch (e) { /* 备份失败不影响主流程 */ }

  // 2. 原子写: 写临时文件 -> rename 覆盖
  var tmpPath = DB_FILE + ".tmp";
  await fs.promises.writeFile(tmpPath, json, "utf8");
  await fs.promises.rename(tmpPath, DB_FILE);
}

// 查找最新备份文件
function _latestBackup() {
  try {
    if (!fs.existsSync(BACKUP_DIR)) return null;
    var files = fs.readdirSync(BACKUP_DIR).filter(function(f) { return f.endsWith(".json"); }).sort();
    return files.length > 0 ? path.join(BACKUP_DIR, files[files.length - 1]) : null;
  } catch (e) { return null; }
}

// 清理旧备份, 只保留最近 MAX_BACKUPS 个
async function _cleanOldBackups() {
  try {
    if (!fs.existsSync(BACKUP_DIR)) return;
    var files = (await fs.promises.readdir(BACKUP_DIR)).filter(function(f) { return f.endsWith(".json"); }).sort();
    while (files.length > MAX_BACKUPS) {
      var old = files.shift();
      await fs.promises.unlink(path.join(BACKUP_DIR, old));
    }
  } catch (e) {}
}

// ---- 读写串行化队列 ----
// server-data.json 是单文件存储, 多请求并发时 loadDB/modify/saveDB 会交叉:
//   A: loadDB() -> 改 orders  -> saveDB()
//   B:        loadDB() (读到旧快照) -> 改 importLog -> saveDB()  <- A 的 orders 被覆盖
// 用 FIFO 队列把所有涉及 DB 的任务串行执行, 保证每次 saveDB 基于最新状态.
const _dbQueue = [];
let _dbBusy = false;
function dbSerial(task) {
  return new Promise((resolve, reject) => {
    _dbQueue.push({ task, resolve, reject });
    if (!_dbBusy) _dbDrain();
  });
}
async function _dbDrain() {
  _dbBusy = true;
  while (_dbQueue.length) {
    const { task, resolve, reject } = _dbQueue.shift();
    try { resolve(await task()); } catch (e) { reject(e); }
  }
  _dbBusy = false;
}
// 原子读: 读快照期间不会被其他写操作插入
function dbRead(selector) {
  return dbSerial(async () => selector(await loadDB()));
}
// 原子写: loadDB -> mutate -> saveDB 三步作为一个不可分割任务
function dbWrite(mutator) {
  return dbSerial(async () => {
    const db = await loadDB();
    const result = await mutator(db);
    await saveDB(db);
    return result;
  });
}
function queueStats() {
  return { busy: _dbBusy, pending: _dbQueue.length };
}

// ---- get LAN IP ----
function getLocalIP() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === "IPv4" && !iface.internal) return iface.address;
    }
  }
  return null;
}

// ---- MIME types ----
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".gif": "image/gif",
  ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".json": "application/json", ".woff2": "font/woff2",
  ".map": "application/json",
};

function sendJSON(res, obj, status) {
  const body = JSON.stringify(obj);
  res.writeHead(status || 200, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    var chunks = [];
    var total = 0;
    req.on("data", function(c) { chunks.push(c); total += c.length; if (total > 50e6) { chunks = []; req.destroy(); resolve(null); } });
    req.on("end", function() { try { var body = Buffer.concat(chunks).toString("utf8"); resolve(JSON.parse(body)); } catch(e) { resolve(null); } });
    req.on("error", function() { resolve(null); });
  });
}

const server = http.createServer((req, res) => {
  // 统一错误兜底: 任何路由抛错 (磁盘满/写失败/JSON 解析失败等) 都返回 500,
  // 不让 reject 挂起导致客户端无响应; 用 res.writableEnded 防二次响应
  handleRequest(req, res).catch((err) => {
    console.error("[REQ] Unhandled:", err && err.message);
    try { if (!res.writableEnded) sendJSON(res, { ok: false, error: "Internal server error" }, 500); } catch(e) {}
  });
});

async function handleRequest(req, res) {
  const url = new URL(req.url, "http://localhost:" + PORT);
  const pathname = url.pathname;

  // CORS preflight
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    res.end();
    return;
  }

  // ---- 健康检查 (供 watchdog 心跳探测) ----
  if (pathname === "/api/health") {
    sendJSON(res, { ok: true, port: PORT, uptime: process.uptime() });
    return;
  }

  // ---- 队列状态查询 (调试/监控用) ----
  if (pathname === "/api/queue/status") {
    sendJSON(res, { ok: true, ...queueStats() });
    return;
  }

  // ---- API: /api/orders ----
  if (pathname === "/api/orders") {
    if (req.method === "GET") {
      sendJSON(res, await dbRead(db => ({ ok: true, orders: db.orders, rev: db.rev || 0 })));
    } else if (req.method === "POST") {
      const body = await readBody(req);
      if (!body || !Array.isArray(body.orders)) {
        sendJSON(res, { ok: false, error: "Invalid body: { orders: [...] } expected" }, 400);
        return;
      }
      var _cnt = await dbWrite(db => { db.orders = body.orders; db.rev = (db.rev || 0) + 1; return { ok: true, count: db.orders.length, rev: db.rev }; });
    sendJSON(res, _cnt);
    ws.broadcast(JSON.stringify({ type: "orders_sync", orders: body.orders, rev: _cnt.rev, source: req.socket.remoteAddress, clientId: body.clientId }));
    } else {
      sendJSON(res, { ok: false, error: "Method not allowed" }, 405);
    }
    return;
  }

  // ---- API: /api/orders/rev (轻量版本号查询, 供前端轮询兜底判断是否有远端改动) ----
  if (pathname === "/api/orders/rev") {
    if (req.method === "GET") {
      sendJSON(res, await dbRead(db => ({ ok: true, rev: db.rev || 0, count: (db.orders || []).length })));
    } else {
      sendJSON(res, { ok: false, error: "Method not allowed" }, 405);
    }
    return;
  }

  // ---- API: /api/orders/update (增量更新: 按行 upsert/delete, 不全量覆盖) ----
  if (pathname === "/api/orders/update") {
    if (req.method === "POST") {
      const body = await readBody(req);
      if (!body || (!Array.isArray(body.upserts) && !Array.isArray(body.deletes))) {
        sendJSON(res, { ok: false, error: "Invalid body: { upserts: [...], deletes: [...] } expected" }, 400);
        return;
      }
      // 乐观并发控制: 客户端持有 baseRev, 写入时校验是否已落后于服务端最新 rev.
      // 落后 = 其快照过期, 写入会覆盖他人修改 -> 拒绝并返回当前最新数据, 强制客户端刷新.
      // force=true 跳过校验 (仅用于客户端明确"强制覆盖"的场景, 默认不使用).
      var _result = await dbWrite(db => {
        if (!Array.isArray(db.orders)) db.orders = [];
        var curRev = db.rev || 0;
        if (!body.force && typeof body.baseRev === "number" && body.baseRev < curRev) {
          // 过期写入: 返回当前完整数据, 让客户端重置本地状态后重试
          return { ok: false, staleRev: true, rev: curRev, orders: db.orders };
        }
        var orderMap = {};
        db.orders.forEach(function(o) { orderMap[o.id] = o; });
        // 1) Apply upserts: replace existing or append new
        (body.upserts || []).forEach(function(row) {
          if (row && row.id) orderMap[row.id] = row;
        });
        // 2) Apply deletes: remove by id, also remove orphan child orders (splitFromId points to deleted)
        var deleteSet = {};
        (body.deletes || []).forEach(function(id) { deleteSet[id] = true; });
        // Also mark children of deleted parents
        Object.keys(orderMap).forEach(function(id) {
          var o = orderMap[id];
          if (o && o.splitFromId && deleteSet[o.splitFromId]) deleteSet[id] = true;
        });
        // Rebuild orders array from map (excluding deleted)
        db.orders = Object.keys(orderMap)
          .filter(function(id) { return !deleteSet[id]; })
          .map(function(id) { return orderMap[id]; });
        db.rev = curRev + 1;
        return { ok: true, count: db.orders.length, rev: db.rev };
      });
      // 过期写入: 不广播, 返回 409 让客户端拉取最新数据
      if (_result.staleRev) {
        sendJSON(res, _result, 409);
        return;
      }
      sendJSON(res, _result);
      ws.broadcast(JSON.stringify({ type: "orders_patch", upserts: body.upserts || [], deletes: body.deletes || [], rev: _result.rev, clientId: body.clientId }));
    } else {
      sendJSON(res, { ok: false, error: "Method not allowed" }, 405);
    }
    return;
  }

  // ---- API: /api/settings/remoteFetch ----
  if (pathname === "/api/settings/remoteFetch") {
    if (req.method === "GET") {
      sendJSON(res, await dbRead(db => ({ ok: true, config: db.remoteFetchConfig || {} })));
    } else if (req.method === "POST") {
      const body = await readBody(req);
      if (!body || typeof body.config !== "object" || Array.isArray(body.config)) {
        sendJSON(res, { ok: false, error: "Invalid body: { config: {...} } expected" }, 400);
        return;
      }
      var _ok = await dbWrite(db => { db.remoteFetchConfig = body.config; return { ok: true }; });
    sendJSON(res, _ok);
    ws.broadcast(JSON.stringify({ type: "config_sync", key: "remoteFetchConfig", config: body.config }));
    } else {
      sendJSON(res, { ok: false, error: "Method not allowed" }, 405);
    }
    return;
  }

  // ---- API: /api/settings/processConfig ----
  if (pathname === "/api/settings/processConfig") {
    if (req.method === "GET") {
      sendJSON(res, await dbRead(db => ({ ok: true, config: db.processConfig || {} })));
    } else if (req.method === "POST") {
      const body = await readBody(req);
      if (!body || typeof body.config !== "object" || Array.isArray(body.config)) {
        sendJSON(res, { ok: false, error: "Invalid body: { config: {...} } expected" }, 400);
        return;
      }
      var _ok = await dbWrite(db => { db.processConfig = body.config; return { ok: true }; });
    sendJSON(res, _ok);
    ws.broadcast(JSON.stringify({ type: "config_sync", key: "processConfig", config: body.config }));
    } else {
      sendJSON(res, { ok: false, error: "Method not allowed" }, 405);
    }
    return;
  }

  // ---- API: /api/settings/lineLeadTypes ----
  if (pathname === "/api/settings/lineLeadTypes") {
    if (req.method === "GET") {
      sendJSON(res, await dbRead(db => ({ ok: true, lineLeadTypes: db.lineLeadTypes || [] })));
    } else if (req.method === "POST") {
      const body = await readBody(req);
      if (!body || !Array.isArray(body.lineLeadTypes)) {
        sendJSON(res, { ok: false, error: "Invalid body: { lineLeadTypes: [...] } expected" }, 400);
        return;
      }
      var _ok = await dbWrite(db => { db.lineLeadTypes = body.lineLeadTypes; return { ok: true }; });
    sendJSON(res, _ok);
    ws.broadcast(JSON.stringify({ type: "config_sync", key: "lineLeadTypes", config: body.lineLeadTypes }));
    } else {
      sendJSON(res, { ok: false, error: "Method not allowed" }, 405);
    }
    return;
  }

  // ---- API: /api/settings/operators ----
  if (pathname === "/api/settings/operators") {
    if (req.method === "GET") {
      sendJSON(res, await dbRead(db => ({ ok: true, operators: db.operators || [] })));
    } else if (req.method === "POST") {
      const body = await readBody(req);
      if (!body || !Array.isArray(body.operators)) {
        sendJSON(res, { ok: false, error: "Invalid body: { operators: [...] } expected" }, 400);
        return;
      }
      var _ok = await dbWrite(db => { db.operators = body.operators; return { ok: true }; });
    sendJSON(res, _ok);
    ws.broadcast(JSON.stringify({ type: "config_sync", key: "operators", config: body.operators }));
    } else {
      sendJSON(res, { ok: false, error: "Method not allowed" }, 405);
    }
    return;
  }

  // ---- API: /api/importLog ----
  if (pathname === "/api/importLog") {
    if (req.method === "GET") {
      sendJSON(res, await dbRead(db => ({ ok: true, log: db.importLog || [] })));
    } else if (req.method === "POST") {
      const body = await readBody(req);
      if (!body || !body.entry) {
        sendJSON(res, { ok: false, error: "Invalid body: { entry: {...} } expected" }, 400);
        return;
      }
      sendJSON(res, await dbWrite(db => {
        if (!Array.isArray(db.importLog)) db.importLog = [];
        db.importLog.unshift({ time: body.entry.time || new Date().toISOString(), source: body.entry.source || "", count: body.entry.count || 0 });
        db.importLog = db.importLog.slice(0, 100);
        return { ok: true };
      }));
    } else {
      sendJSON(res, { ok: false, error: "Method not allowed" }, 405);
    }
    return;
  }

  // ---- API: /api/schedule ----
  if (pathname === "/api/schedule") {
    if (req.method === "GET") {
      sendJSON(res, await dbRead(db => ({ ok: true, schedule: db.schedule })));
    } else if (req.method === "POST") {
      const body = await readBody(req);
      if (!body) { sendJSON(res, { ok: false, error: "Invalid body" }, 400); return; }
      var _ok = await dbWrite(db => { db.schedule = { anchorMs: body.anchorMs, jobs: body.jobs }; return { ok: true }; });
    sendJSON(res, _ok);
    ws.broadcast(JSON.stringify({ type: "schedule_sync", anchorMs: body.anchorMs, jobs: body.jobs }));
    } else {
      sendJSON(res, { ok: false, error: "Method not allowed" }, 405);
    }
    return;
  }

  // ---- Static files ----
  let filePath = path.join(ROOT, pathname === "/" ? "production-schedule.html" : decodeURIComponent(pathname));
  // Prevent path traversal
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); res.end("Forbidden"); return; }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found: " + pathname);
      return;
    }
    const ext = path.extname(filePath);
    fs.readFile(filePath, (err2, data) => {
      if (err2) { res.writeHead(500); res.end("Internal error"); return; }
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        // 禁止浏览器缓存静态文件: 每次刷新都拿到最新代码, 避免同事浏览器仍运行
        // 旧版 JS (无 WebSocket), 导致"改了之后要刷新才看得到别人改动"
        "Cache-Control": "no-store"
      });
      res.end(data);
    });
  });
}

// ---- WebSocket upgrade handler ----
server.on("upgrade", (req, socket, head) => {
  if (req.url === "/ws") {
    ws.handleUpgrade(req, socket);
  } else {
    socket.destroy();
  }
});
server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error("\n[ERROR] Port " + PORT + " is already in use.");
    console.error("  1. Stop the old server (Task Manager -> python3.12 -> End Task)");
    console.error("  2. Or use a different port:  node server.js 8766\n");
  } else {
    console.error("[ERROR]", err.message);
  }
  process.exit(1);
});

server.listen(PORT, "0.0.0.0", () => {
  const ip = getLocalIP();
  console.log("=".repeat(55));
  console.log("  DIP Scheduling System - Node.js Server");
  console.log("=".repeat(55));
  console.log("  DB:      data/server-data.json  (relative to server.js)");
  console.log("  Port:    " + PORT);
  console.log("  Queue:   DB read/write serialized (prevents concurrent data loss)");
  console.log("  WS:      WebSocket sync on /ws (" + ws.clientCount() + " clients)")
  console.log();
  console.log("  Access:");
  console.log("    http://localhost:" + PORT + "/production-schedule.html");
  if (ip) {
    console.log("    http://" + ip + ":" + PORT + "/production-schedule.html  (LAN)");
    console.log();
    console.log("  Share with colleagues:  http://" + ip + ":" + PORT + "/production-schedule.html");
    console.log("  First time? Run \"开放网络访问.bat\" as Administrator (firewall rule)");
  }
  console.log();
  console.log("  Press Ctrl+C to stop");
  console.log("=".repeat(55));
});
