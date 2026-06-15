import { parseImportedSymbols } from "./import-symbols.js";

async function readJson(url, options = {}) {
  const response = await fetch(url, {
    method: options.method || "GET",
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {})
    },
    body: options.body
  });

  const text = await response.text();
  let payload = {};

  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      const hint = response.status === 404
        ? "接口不存在，请停止旧进程后重新运行 npm run dev，并使用终端打印的端口打开页面。"
        : `服务器返回非 JSON：${text.slice(0, 120)}`;
      const error = new Error(hint);
      error.code = response.status === 404 ? "API_NOT_FOUND" : "INVALID_JSON";
      throw error;
    }
  }

  if (!response.ok) {
    const error = new Error(payload?.error?.message || "Request failed");
    error.code = payload?.error?.code || "REQUEST_FAILED";
    throw error;
  }

  return payload;
}

export async function fetchHealth() {
  return readJson("/api/health");
}

export async function searchStocks(query) {
  const payload = await readJson(`/api/stock/search?query=${encodeURIComponent(query)}`);
  return payload.items ?? [];
}

function appendRefreshParam(url, options = {}) {
  return options.forceRefresh ? `${url}&refresh=1` : url;
}

export async function fetchDailyStock(symbol, days = 160, options = {}) {
  const url = `/api/stock/daily?symbol=${encodeURIComponent(symbol)}&days=${encodeURIComponent(days)}`;
  return readJson(appendRefreshParam(url, options));
}

export async function fetchTrendCandidates(options = {}) {
  const url = "/api/stock/trend-candidates?";
  return readJson(options.forceRefresh ? `${url}refresh=1` : "/api/stock/trend-candidates");
}

export async function fetchQmtPositions() {
  return readJson("/api/qmt/positions");
}

export async function fetchQmtConfig() {
  return readJson("/api/qmt/config");
}

export async function saveQmtConfig(config) {
  return readJson("/api/qmt/config", {
    method: "POST",
    body: JSON.stringify(config)
  });
}

export async function fetchFeishuConfig() {
  return readJson("/api/feishu/config");
}

export async function saveFeishuConfig(config) {
  return readJson("/api/feishu/config", {
    method: "POST",
    body: JSON.stringify(config)
  });
}

export async function sendFeishuMessage(payload) {
  return readJson("/api/feishu/message", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function fetchLiveState() {
  return readJson("/api/live/state");
}

export async function saveLiveControl(patch) {
  return readJson("/api/live/control", {
    method: "POST",
    body: JSON.stringify(patch)
  });
}

export async function fetchStrategies() {
  return readJson("/api/strategies");
}

export async function evaluateStrategySignal(strategy, stock) {
  return readJson("/api/strategy/evaluate", {
    method: "POST",
    body: JSON.stringify({ strategy, stock })
  });
}

export async function approveRiskOrder(order, context, state) {
  return readJson("/api/risk/approve", {
    method: "POST",
    body: JSON.stringify({
      order,
      context,
      ...(state ? { state } : {})
    })
  });
}

export async function evaluateLivePipeline(payload) {
  return readJson("/api/live/evaluate", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function fetchMorningBrief(payload) {
  return readJson("/api/morning/brief", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function fetchReviewLifecycle() {
  return readJson("/api/review/lifecycle");
}

export async function evaluateReviewLifecycle(payload = {}) {
  return readJson("/api/review/lifecycle/evaluate", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function fetchBrinsonAttribution(payload) {
  return readJson("/api/review/brinson", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function fetchTradeRecords(payload = {}) {
  return readJson("/api/review/trade_record", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function fetchWalkForwardReport(payload) {
  return readJson("/api/review/walk_forward", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function importStockListFromFile(file) {
  const text = await file.text();
  return parseImportedSymbols(text);
}
