// ============================================================
// DIP 排产系统 - 心跳守护进程 (watchdog.js)
// 每 15 秒对 server 发 HTTP 心跳, 连续 3 次无响应判定失联,
// 自动清理 8765 端口残余进程并重启 server.js
// 用法: node watchdog.js [port]    默认端口 8765
// ============================================================
const http = require("http");
const { execSync, spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

const PORT = parseInt(process.argv[2]) || 8765;
const ROOT = __dirname;
const LOG_FILE = path.join(ROOT, "watchdog.log");

// ---- 配置 ----
const CHECK_INTERVAL = 15000;   // 心跳间隔 15 秒
const HEARTBEAT_TIMEOUT = 5000; // 单次心跳超时 5 秒
const MAX_FAILURES = 3;         // 连续失败 3 次 = 判定失联
const STARTUP_GRACE = 12000;   // 重启后宽限 12 秒 (等 server 起来)
const CLEANUP_DELAY = 2000;    // 杀进程后等 2 秒再重启 (等端口释放)

let failures = 0;
let lastRestart = 0;

// ---- 日志 (同时输出到控制台和文件) ----
function log(msg) {
  const ts = new Date().toLocaleString("zh-CN", { hour12: false });
  const line = "[" + ts + "] " + msg;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + "\n"); } catch (e) {}
}

// ---- 心跳探测 ----
function heartbeat() {
  return new Promise(function (resolve) {
    const req = http.get(
      { hostname: "localhost", port: PORT, path: "/api/health", timeout: HEARTBEAT_TIMEOUT },
      function (res) {
        let data = "";
        res.on("data", function (c) { data += c; });
        res.on("end", function () {
          try { resolve(JSON.parse(data).ok === true); }
          catch (e) { resolve(false); }
        });
      }
    );
    req.on("error", function () { resolve(false); });
    req.on("timeout", function () { req.destroy(); resolve(false); });
  });
}

// ---- 清理端口残余进程 ----
function killPort(port) {
  try {
    const out = execSync(
      'netstat -ano | findstr ":' + port + '" | findstr LISTENING',
      { encoding: "utf8" }
    );
    const pids = new Set();
    out.split("\n").forEach(function (line) {
      const m = line.match(/\s+(\d+)\s*$/);
      if (m) pids.add(m[1]);
    });
    pids.forEach(function (pid) {
      try {
        execSync("taskkill /PID " + pid + " /F", { stdio: "ignore" });
        log("  killed residual PID " + pid);
      } catch (e) {}
    });
    return pids.size;
  } catch (e) {
    return 0; // netstat 没找到 = 无残余
  }
}

// ---- 启动 server ----
function startServer() {
  log("Starting server.js " + PORT + " ...");
  const proc = spawn("node", ["server.js", String(PORT)], {
    cwd: ROOT,
    detached: true,
    stdio: "ignore"
  });
  proc.unref(); // 父子解绑: watchdog 挂了 server 不跟着死
  lastRestart = Date.now();
  log("Server started (PID=" + proc.pid + ")");
}

// ---- 单次检测 ----
async function check() {
  // 重启宽限期内跳过检测
  if (Date.now() - lastRestart < STARTUP_GRACE) return;

  const ok = await heartbeat();

  if (ok) {
    if (failures > 0) log("Server recovered");
    failures = 0;
    return;
  }

  // 心跳失败
  failures++;
  log("Heartbeat FAILED (" + failures + "/" + MAX_FAILURES + ")");

  if (failures < MAX_FAILURES) return;

  // ---- 判定失联, 开始恢复 ----
  log("=== SERVER LOST CONTACT! Initiating recovery ===");

  // 1) 清理端口残余
  const killed = killPort(PORT);
  if (killed > 0) log("Cleaned up " + killed + " residual process(es)");
  else log("No residual process on port " + PORT);

  // 2) 等端口释放
  log("Waiting " + (CLEANUP_DELAY / 1000) + "s for port to release...");
  await new Promise(function (r) { setTimeout(r, CLEANUP_DELAY); });

  // 3) 重启
  startServer();

  // 4) 重置计数, 进入宽限期
  failures = 0;
  log("Recovery done. " + (STARTUP_GRACE / 1000) + "s grace period before next check.");
}

// ---- 主入口 ----
async function main() {
  log("===== Watchdog started =====");
  log("  Port:       " + PORT);
  log("  Interval:   " + (CHECK_INTERVAL / 1000) + "s");
  log("  Max fails:  " + MAX_FAILURES + " (auto-restart after)");
  log("  Grace:      " + (STARTUP_GRACE / 1000) + "s after restart");
  log("  Log file:   " + LOG_FILE);
  log("==============================");

  // 检查 server 是否已在运行
  const alive = await heartbeat();
  if (!alive) {
    log("Server not running, starting...");
    killPort(PORT);
    await new Promise(function (r) { setTimeout(r, 1000); });
    startServer();
  } else {
    log("Server already running, monitoring...");
  }

  // 定时检测循环
  setInterval(check, CHECK_INTERVAL);

  // 保持进程不退出
  process.stdin.resume();
}

main();