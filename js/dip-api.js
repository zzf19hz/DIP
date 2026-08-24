// ============================================================
// DIP 排产系统 - 前端数据访问层 (dip-api.js)
// 通过 fetch 调用 server.js 提供的 REST API 读写 server-data.json
// 替换原来的 localStorage 存储
// ============================================================

window.DIPApi = (function () {
  // 客户端唯一标识: 用于区分自己发出的广播, 避免自播覆盖本地新编辑
  var _clientId = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  // 通用请求封装
  async function request(path, options) {
    const resp = await fetch(path, options);
    if (!resp.ok) {
      let msg = 'HTTP ' + resp.status;
      try {
        const j = await resp.json();
        if (j && j.error) msg = j.error;
      } catch (e) { /* ignore */ }
      throw new Error(msg);
    }
    return resp.json();
  }

  // ---- 串行写队列 ----
  // 同一 path 的 POST 请求串行排队执行, 避免快速连续编辑时多个并发请求
  // 互相覆盖 (即便 server 端已串行化, 前端排队还能减少无效请求 + 配合防抖).
  // 实现: 每个 path 维护一条 promise 链, 后续写等前一个完成再发出.
  const _writeChains = {};
  function write(path, body) {
    const prev = _writeChains[path] || Promise.resolve();
    const p = prev.then(() => request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }));
    // 错误不中断链, 后续写仍可继续; 真正的 reject 传给调用方
    _writeChains[path] = p.catch(function () { /* 链不断 */ });
    return p;
  }

  // 读取全部订单 (含服务端版本号 rev, 用于乐观并发控制)
  async function loadOrders() {
    const data = await request('/api/orders', { method: 'GET' });
    if (!data || !data.ok) throw new Error('加载订单失败');
    var orders = Array.isArray(data.orders) ? data.orders : [];
    // 附带 rev: loadOrders 的调用方可据此更新本地版本号, 后续写入带上 baseRev 校验
    orders._rev = (typeof data.rev === "number") ? data.rev : 0;
    return orders;
  }

  // 保存全部订单 (全量覆盖)
  async function saveOrders(orders) {
    const data = await write('/api/orders', { orders: orders, clientId: _clientId });
    return data && data.ok;
  }

  // 增量更新: 只发送被修改/新增/删除的行, 避免全量覆盖其他用户的修改
  // baseRev: 客户端读取时的服务端版本号; 服务端校验若已落后会拒绝 (409 staleRev)
  // 复用 _writeChains 串行队列 (/api/orders/update), 但需透传 409 staleRev 错误
  async function updateOrders(upserts, deletes, baseRev) {
    var path = '/api/orders/update';
    var body = { upserts: upserts || [], deletes: deletes || [], clientId: _clientId };
    if (typeof baseRev === "number") body.baseRev = baseRev;
    var prev = _writeChains[path] || Promise.resolve();
    var p = prev.then(function () {
      return fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }).then(function (resp) {
        return resp.json().then(function (data) {
          if (!resp.ok) {
            if (resp.status === 409 && data && data.staleRev) {
              var err = new Error('staleRev');
              err.staleRev = true;
              err.rev = data.rev;
              err.orders = data.orders;
              throw err;
            }
            var msg = (data && data.error) ? data.error : ('HTTP ' + resp.status);
            throw new Error(msg);
          }
          return { ok: !!(data && data.ok), rev: (data && typeof data.rev === "number") ? data.rev : undefined };
        });
      });
    });
    _writeChains[path] = p.catch(function () { /* 链不断 */ });
    return p;
  }

  // 读取最近一次排单结果
  async function loadSchedule() {
    const data = await request('/api/schedule', { method: 'GET' });
    if (!data || !data.ok) return null;
    return data.schedule || null;
  }

  // 保存排单结果
  async function saveSchedule(anchorMs, jobs) {
    const data = await write('/api/schedule', { anchorMs: anchorMs, jobs: jobs });
    return data && data.ok;
  }

  // 读取远程拉取配置 (存服务端 JSON 数据库)
  async function loadRemoteFetchConfig() {
    const data = await request('/api/settings/remoteFetch', { method: 'GET' });
    if (!data || !data.ok) return {};
    return data.config || {};
  }

  // 保存远程拉取配置
  async function saveRemoteFetchConfig(config) {
    const data = await write('/api/settings/remoteFetch', { config: config || {} });
    return data && data.ok;
  }

  // 读取工艺参数配置 (存服务端 JSON 数据库)
  async function loadProcessConfig() {
    const data = await request('/api/settings/processConfig', { method: 'GET' });
    if (!data || !data.ok) return {};
    return data.config || {};
  }

  // 保存工艺参数配置
  async function saveProcessConfig(config) {
    const data = await write('/api/settings/processConfig', { config: config || {} });
    return data && data.ok;
  }

  // 读取产线有铅/无铅配置
  async function loadLineLeadTypes() {
    const data = await request('/api/settings/lineLeadTypes', { method: 'GET' });
    if (!data || !data.ok) return [];
    return Array.isArray(data.lineLeadTypes) ? data.lineLeadTypes : [];
  }

  // 保存产线有铅/无铅配置
  async function saveLineLeadTypes(list) {
    const data = await write('/api/settings/lineLeadTypes', { lineLeadTypes: Array.isArray(list) ? list : [] });
    return data && data.ok;
  }

  // 读取填写人列表
  async function loadOperators() {
    const data = await request('/api/settings/operators', { method: 'GET' });
    if (!data || !data.ok) return [];
    return Array.isArray(data.operators) ? data.operators : [];
  }

  // 保存填写人列表
  async function saveOperators(list) {
    const data = await write('/api/settings/operators', { operators: Array.isArray(list) ? list : [] });
    return data && data.ok;
  }

  // 读取导入记录
  async function loadImportLog() {
    const data = await request('/api/importLog', { method: 'GET' });
    if (!data || !data.ok) return [];
    return Array.isArray(data.log) ? data.log : [];
  }

  // 添加导入记录
  async function addImportLog(entry) {
    const data = await write('/api/importLog', { entry: entry });
    return data && data.ok;
  }

  // 暴露接口
  // ---- WebSocket 实时同步 ----
  var _ws = null;
  var _wsReconnectTimer = null;
  var _wsHandlers = { orders_sync: [], schedule_sync: [], config_sync: [], connected: [] };
  var _statusHandlers = [];  // WebSocket 连接状态变化监听 (true=已连接 / false=断开)
  var _wsQueue = []; // 断线期间缓存消息

  function _wsConnect() {
    try {
      var proto = location.protocol === "https:" ? "wss:" : "ws:";
      _ws = new WebSocket(proto + "//" + location.host + "/ws");
      _ws.onopen = function() {
        _wsQueue = [];
        _wsHandlers.connected.forEach(function(h) { h(); });
        _statusHandlers.forEach(function(h) { h(true); });
      };
      _ws.onmessage = function(ev) {
        try {
          var msg = JSON.parse(ev.data);
          if (msg.type && _wsHandlers[msg.type]) {
            _wsHandlers[msg.type].forEach(function(h) { h(msg); });
          }
        } catch(e) {}
      };
      _ws.onclose = function() {
        _ws = null;
        _statusHandlers.forEach(function(h) { h(false); });
        if (_wsReconnectTimer) clearTimeout(_wsReconnectTimer);
        _wsReconnectTimer = setTimeout(_wsConnect, 3000);
      };
      _ws.onerror = function() { /* onclose will handle reconnect */ };
    } catch(e) {
      if (_wsReconnectTimer) clearTimeout(_wsReconnectTimer);
      _wsReconnectTimer = setTimeout(_wsConnect, 3000);
    }
  }

  // 自动连接
  _wsConnect();

  // 监听同步事件
  function onSync(type, handler) {
    if (!_wsHandlers[type]) _wsHandlers[type] = [];
    _wsHandlers[type].push(handler);
  }

  // 订阅连接状态变化 (true=已连接 / false=断开/重连中)
  function onStatusChange(handler) {
    _statusHandlers.push(handler);
    // 若注册时 WS 已连上 (onopen 早于 useEffect 注册的竞态), 立即补发一次当前状态,
    // 避免徽章卡在 "未连接"
    if (_ws && _ws.readyState === 1) handler(true);
  }

  // 轻量查询服务端版本号 (轮询兜底用: 不拉全量数据)
  async function getRev() {
    const data = await request('/api/orders/rev', { method: 'GET' });
    if (!data || !data.ok) return { rev: -1 };
    return data;
  }

  // 获取 WS 连接状态
  function wsStatus() {
    if (!_ws) return "disconnected";
    return _ws.readyState === 1 ? "connected" : (_ws.readyState === 0 ? "connecting" : "disconnected");
  }

  return {
    loadOrders: loadOrders,
    saveOrders: saveOrders,
    updateOrders: updateOrders,
    loadSchedule: loadSchedule,
    saveSchedule: saveSchedule,
    loadRemoteFetchConfig: loadRemoteFetchConfig,
    saveRemoteFetchConfig: saveRemoteFetchConfig,
    loadProcessConfig: loadProcessConfig,
    saveProcessConfig: saveProcessConfig,
    loadOperators: loadOperators,
    saveOperators: saveOperators,
    loadLineLeadTypes: loadLineLeadTypes,
    saveLineLeadTypes: saveLineLeadTypes,
    loadImportLog: loadImportLog,
    addImportLog: addImportLog,
    onSync: onSync,
    wsStatus: wsStatus,
    onStatusChange: onStatusChange,
    getRev: getRev,
    getClientId: function() { return _clientId; }
  };
})();