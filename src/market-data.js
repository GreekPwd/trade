import { parseImportedSymbols } from "./market-data-service.js";

async function readJson(url, options = {}) {
  const response = await fetch(url, {
    method: options.method || "GET",
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {})
    },
    body: options.body
  });

  const payload = await response.json();

  if (!response.ok) {
    const error = new Error(payload?.error?.message || "Request failed");
    error.code = payload?.error?.code || "REQUEST_FAILED";
    throw error;
  }

  return payload;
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

export async function importStockListFromFile(file) {
  const text = await file.text();
  return parseImportedSymbols(text);
}
