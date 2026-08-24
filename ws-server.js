// ============================================================
// DIP 排产系统 - WebSocket 服务端 (ws-server.js)
// 零依赖实现: 基于 Node.js 内置 http + crypto 模块
// 提供: 连接管理 / 帧解析 / 帧编码 / 广播
// ============================================================

const crypto = require("crypto");

const MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

const clients = new Set();

function handleUpgrade(req, socket) {
  const key = req.headers["sec-websocket-key"];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash("sha1").update(key + MAGIC).digest("base64");
  const head = [
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    "Sec-WebSocket-Accept: " + accept,
    "",
    ""
  ].join("\r\n");
  socket.write(head);
  clients.add(socket);
  socket._wsBuf = Buffer.alloc(0);
  socket._wsAlive = true;
  socket.on("data", function(chunk) { onData(socket, chunk); });
  socket.on("close", function() { var gone = clients.delete(socket); if (gone) broadcast(JSON.stringify({ type: "clients", count: clients.size })); });
  socket.on("error", function() { var gone = clients.delete(socket); if (gone) broadcast(JSON.stringify({ type: "clients", count: clients.size })); try { socket.destroy(); } catch(e){} });
  sendText(socket, JSON.stringify({ type: "connected", count: clients.size }));
  broadcast(JSON.stringify({ type: "clients", count: clients.size }));
}

function onData(socket, chunk) {
  socket._wsBuf = Buffer.concat([socket._wsBuf, chunk]);
  while (socket._wsBuf.length >= 2) {
    var frame = tryParseFrame(socket._wsBuf);
    if (!frame) break;
    socket._wsBuf = socket._wsBuf.slice(frame.consumed);
    handleFrame(socket, frame);
  }
}

function tryParseFrame(buf) {
  if (buf.length < 2) return null;
  var b0 = buf[0];
  var b1 = buf[1];
  var opcode = b0 & 0x0f;
  var masked = (b1 & 0x80) !== 0;
  var len = b1 & 0x7f;
  var offset = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    len = Number(buf.readBigUInt64BE(2) & 0xffffffffn);
    offset = 10;
  }
  var maskKey = null;
  if (masked) {
    if (buf.length < offset + 4) return null;
    maskKey = buf.slice(offset, offset + 4);
    offset += 4;
  }
  if (buf.length < offset + len) return null;
  var payload = buf.slice(offset, offset + len);
  if (masked && maskKey) {
    var unmasked = Buffer.alloc(len);
    for (var i = 0; i < len; i++) unmasked[i] = payload[i] ^ maskKey[i % 4];
    payload = unmasked;
  }
  return { opcode: opcode, payload: payload, consumed: offset + len };
}

function handleFrame(socket, frame) {
  var opcode = frame.opcode;
  var payload = frame.payload;
  if (opcode === 0x8) {
    // 客户端主动关闭 (浏览器关标签页时会发 Close 帧):
    // 先移除并广播最新在线数; 之后 socket 的 'close' 事件里 clients.delete 会返回 false, 不会重复广播
    var gone = clients.delete(socket);
    sendClose(socket);
    socket.end();
    if (gone) broadcast(JSON.stringify({ type: "clients", count: clients.size }));
    return;
  }
  if (opcode === 0x9) {
    // 服务端 Ping -> 回应 Pong
    try { socket.write(Buffer.from([0x8a, 0x00])); } catch(e) {}
    return;
  }
  if (opcode === 0xA) {
    // 客户端 Pong -> 标记存活 (配合定时心跳清理死连接)
    socket._wsAlive = true;
    return;
  }
  if (opcode === 0x1 || opcode === 0x2) {
    try {
      var msg = JSON.parse(payload.toString("utf8"));
      if (msg.type === "ping") {
        sendText(socket, JSON.stringify({ type: "pong" }));
      }
    } catch (e) {}
  }
}

function sendText(socket, text) {
  try {
    var payload = Buffer.from(text, "utf8");
    socket.write(encodeFrame(payload));
  } catch (e) {}
}

function encodeFrame(payload) {
  var len = payload.length;
  var header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendClose(socket) {
  try { socket.write(Buffer.from([0x88, 0x00])); } catch(e) {}
}

function broadcast(text, excludeSocket) {
  var frame = encodeFrame(Buffer.from(text, "utf8"));
  var dead = [];
  for (var sock of clients) {
    if (sock === excludeSocket) continue;
    try { sock.write(frame); } catch(e) { dead.push(sock); }
  }
  dead.forEach(function(s) {
    try { clients.delete(s); } catch(e) {}
    try { s.destroy(); } catch(e) {}
  });
}

function clientCount() { return clients.size; }

// ---- 心跳存活检测 ----
// 定时给所有客户端发 Ping (opcode 0x9), 浏览器会自动回 Pong.
// 两轮都没回 Pong 的连接判定为死连接 (标签页已关/网络已断), 移除并广播最新在线数,
// 避免"在线人数"和广播目标里残留僵尸连接.
const HEARTBEAT_INTERVAL = 20000;
setInterval(function() {
  var dead = [];
  for (var sock of clients) {
    if (sock._wsAlive) {
      sock._wsAlive = false;
      try { sock.write(Buffer.from([0x89, 0x00])); } catch(e) { dead.push(sock); }
    } else {
      dead.push(sock);
    }
  }
  dead.forEach(function(s) {
    try { clients.delete(s); } catch(e) {}
    try { s.destroy(); } catch(e) {}
  });
  broadcast(JSON.stringify({ type: "clients", count: clients.size }));
}, HEARTBEAT_INTERVAL);

module.exports = { handleUpgrade: handleUpgrade, broadcast: broadcast, sendText: sendText, clientCount: clientCount, clients: clients };
