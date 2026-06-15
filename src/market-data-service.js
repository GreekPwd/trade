import {
  createLiveStateStore,
  recordLiveEvaluation,
  updateLiveControl
} from "./live-state.js";
import { brinsonAttribution, brinsonDemoPayload } from "./brinson.js";
import { createAlertRouter } from "./alert-router.js";
import { buildQuantStrategyDashboard } from "./quant-strategy.js";
import { approveRiskOrder } from "./risk-engine.js";
import {
  evaluateStrategy,
  getStrategyGroups,
  listStrategies
} from "./strategy-registry.js";
import {
  createLifecycleStore,
  evaluateLifecycle,
  registerStrategy,
  summarizeLifecycle,
  updateStrategyKpi
} from "./strategy-lifecycle.js";
import {
  loadTradeRecordsFromCsv,
  loadTradeRecordsFromLiveState,
  summarizeTradeRecords
} from "./trade-record.js";
import { walkForwardAnalysis } from "./walk-forward.js";

function normalizeQuery(value) {
  return String(value || "").trim();
}

const LARGE_CAP_THRESHOLD = 15_000_000_000;

function isAStockItem(item) {
  if (!item) {
    return false;
  }

  const classify = String(item.Classify || "");
  const market = String(item.MktNum || "");
  const securityType = String(item.SecurityTypeName || "");

  return (
    classify === "AStock" &&
    (market === "0" || market === "1") &&
    /深A|沪A|北A/.test(securityType)
  );
}

export function parseSearchResults(payload) {
  const rows = payload?.QuotationCodeTable?.Data;

  if (!Array.isArray(rows)) {
    return [];
  }

  return rows
    .filter(isAStockItem)
    .map((item) => ({
      symbol: String(item.Code || "").trim(),
      name: String(item.Name || "").trim(),
      pinyin: String(item.PinYin || "").trim(),
      quoteId: String(item.QuoteID || "").trim(),
      market: String(item.SecurityTypeName || "").trim()
    }))
    .filter((item) => item.symbol && item.name && item.quoteId);
}

export function pickBestSearchResult(query, results) {
  const safeQuery = normalizeQuery(query).toUpperCase();
  const list = Array.isArray(results) ? results : [];

  if (!safeQuery || !list.length) {
    return null;
  }

  return (
    list.find((item) => item.symbol === safeQuery) ||
    list.find((item) => item.name === safeQuery) ||
    list.find((item) => item.pinyin === safeQuery) ||
    list[0] ||
    null
  );
}

function parseKlineRow(row) {
  const [
    time,
    open,
    close,
    high,
    low,
    volume
  ] = String(row).split(",");

  return {
    time,
    open: Number(open),
    close: Number(close),
    high: Number(high),
    low: Number(low),
    volume: Number(volume)
  };
}

export function parseTrendRankItems(payload) {
  const rows = payload?.data?.diff;

  if (!Array.isArray(rows)) {
    return [];
  }

  return rows
    .map((item) => ({
      symbol: String(item.f12 || "").trim(),
      name: String(item.f14 || "").trim(),
      price: Number(item.f2),
      turnover: Number(item.f6),
      marketCap: Number(item.f20),
      changePercent: Number(item.f8)
    }))
    .filter((item) =>
      item.symbol &&
      item.name &&
      [item.price, item.turnover, item.marketCap].every((value) => Number.isFinite(value) && value > 0)
    );
}

export function filterTrendCandidates(items) {
  return (Array.isArray(items) ? items : [])
    .filter((item) =>
      Number.isFinite(item.turnoverRank) &&
      item.turnoverRank <= 100 &&
      Number.isFinite(item.marketCap) &&
      item.marketCap >= LARGE_CAP_THRESHOLD &&
      Number.isFinite(item.technicalScore) &&
      item.technicalScore >= 80
    )
    .sort((left, right) => {
      if (right.technicalScore !== left.technicalScore) {
        return right.technicalScore - left.technicalScore;
      }

      return left.turnoverRank - right.turnoverRank;
    });
}

export function enrichTrendCandidates(items, scoreBySymbol = {}) {
  const map = scoreBySymbol || {};

  return filterTrendCandidates(
    (Array.isArray(items) ? items : []).map((item) => ({
      ...item,
      technicalScore: Number(map[item.symbol] ?? item.technicalScore ?? 0)
    }))
  );
}

function parseScaledPrice(value) {
  const number = Number(value);

  if (!Number.isFinite(number) || number <= 0) {
    return null;
  }

  return Number((number / 100).toFixed(2));
}

function quoteDateFromTimestamp(timestamp) {
  const number = Number(timestamp);

  if (!Number.isFinite(number) || number <= 0) {
    return {
      quoteTime: "",
      quoteDate: ""
    };
  }

  const date = new Date(number * 1000);
  const quoteTime = date.toISOString();

  return {
    quoteTime,
    quoteDate: quoteTime.slice(0, 10)
  };
}

export function parseRealtimeQuote(payload, stock = {}) {
  const data = payload?.data;

  if (!data) {
    return null;
  }

  const price = parseScaledPrice(data.f43);
  const { quoteTime, quoteDate } = quoteDateFromTimestamp(data.f86);

  if (!price || !quoteDate) {
    return null;
  }

  return {
    symbol: String(data.f57 || stock.symbol || "").trim(),
    name: String(data.f58 || stock.name || "").trim(),
    quoteId: String(stock.quoteId || "").trim(),
    market: String(stock.market || "").trim(),
    price,
    open: parseScaledPrice(data.f46) ?? price,
    high: parseScaledPrice(data.f44) ?? price,
    low: parseScaledPrice(data.f45) ?? price,
    volume: Number.isFinite(Number(data.f47)) ? Number(data.f47) : 0,
    quoteTime,
    quoteDate
  };
}

function mergeRealtimeQuote(dailyData, quote) {
  if (!quote) {
    return {
      ...dailyData,
      asOfDate: dailyData.candles.at(-1)?.time || "",
      quoteTime: ""
    };
  }

  const candles = [...dailyData.candles];
  const lastCandle = candles.at(-1);
  const realtimeCandle = {
    time: quote.quoteDate,
    open: quote.open,
    close: quote.price,
    high: quote.high,
    low: quote.low,
    volume: quote.volume
  };

  if (!lastCandle || quote.quoteDate > lastCandle.time) {
    candles.push(realtimeCandle);
  } else if (quote.quoteDate === lastCandle.time) {
    candles[candles.length - 1] = {
      ...lastCandle,
      open: quote.open,
      close: quote.price,
      high: Math.max(lastCandle.high, quote.high, quote.price),
      low: Math.min(lastCandle.low, quote.low, quote.price),
      volume: quote.volume || lastCandle.volume
    };
  }

  return {
    ...dailyData,
    symbol: quote.symbol || dailyData.symbol,
    name: quote.name || dailyData.name,
    latestClose: quote.price,
    asOfDate: quote.quoteDate,
    quoteTime: quote.quoteTime,
    candles
  };
}

export function parseDailyKlines(payload, stock = {}) {
  const data = payload?.data;
  const rows = data?.klines;

  if (!data || !Array.isArray(rows) || !rows.length) {
    throw new Error("No daily kline data available");
  }

  const candles = rows
    .map(parseKlineRow)
    .filter((item) =>
      item.time &&
      [item.open, item.close, item.high, item.low, item.volume].every((value) => Number.isFinite(value))
    );

  if (!candles.length) {
    throw new Error("Unable to parse daily kline data");
  }

  return {
    symbol: String(data.code || stock.symbol || "").trim(),
    name: String(data.name || stock.name || "").trim(),
    quoteId: String(stock.quoteId || "").trim(),
    market: String(stock.market || "").trim(),
    latestClose: candles[candles.length - 1].close,
    candles
  };
}

export function parseImportedSymbols(text) {
  const tokens = String(text || "")
    .split(/[\r\n,;，；\t ]+/)
    .map((item) => item.trim())
    .filter(Boolean);

  return [...new Set(tokens)];
}

export function parseTencentDailyKlines(payload, stock = {}) {
  const code = tencentCodeFromQuoteId(stock.quoteId);
  const rows = payload?.data?.[code]?.qfqday || payload?.data?.[code]?.day;

  if (!Array.isArray(rows) || !rows.length) {
    throw new Error("No Tencent daily kline data available");
  }

  const candles = rows
    .map((row) => ({
      time: String(row[0] || ""),
      open: Number(row[1]),
      close: Number(row[2]),
      high: Number(row[3]),
      low: Number(row[4]),
      volume: Number(row[5])
    }))
    .filter((item) =>
      item.time &&
      [item.open, item.close, item.high, item.low, item.volume].every((value) => Number.isFinite(value))
    );

  if (!candles.length) {
    throw new Error("Unable to parse Tencent daily kline data");
  }

  return {
    symbol: String(stock.symbol || code.slice(2)).trim(),
    name: String(stock.name || stock.symbol || "").trim(),
    quoteId: String(stock.quoteId || "").trim(),
    market: String(stock.market || "").trim(),
    latestClose: candles.at(-1).close,
    source: "tencent",
    candles
  };
}

function buildSearchUrl(query) {
  const encoded = encodeURIComponent(query);
  return `https://searchapi.eastmoney.com/api/suggest/get?input=${encoded}&type=14&token=D43BF722C8E33BDC906FB84D85E326E8`;
}

function buildTrendRankUrl() {
  return "https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=100&po=1&np=1&fltt=2&fid=f6&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23&fields=f2,f3,f6,f12,f14,f20";
}

function buildDailyUrl(quoteId, days = 160) {
  const end = "20500101";
  const today = new Date();
  const startDate = new Date(today.getTime() - days * 24 * 60 * 60 * 1000);
  const beg = `${startDate.getUTCFullYear()}${String(startDate.getUTCMonth() + 1).padStart(2, "0")}${String(startDate.getUTCDate()).padStart(2, "0")}`;

  return `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${encodeURIComponent(quoteId)}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58&klt=101&fqt=1&beg=${beg}&end=${end}`;
}

function tencentCodeFromQuoteId(quoteId) {
  const [market, symbol] = String(quoteId || "").split(".");

  if (!symbol) {
    return "";
  }

  return `${market === "1" ? "sh" : "sz"}${symbol}`;
}

function buildTencentDailyUrl(quoteId, days = 260) {
  const code = tencentCodeFromQuoteId(quoteId);
  return `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${encodeURIComponent(`${code},day,,,${days},qfq`)}`;
}

function buildRealtimeQuoteUrl(quoteId) {
  return `https://push2.eastmoney.com/api/qt/stock/get?secid=${encodeURIComponent(quoteId)}&fields=f43,f44,f45,f46,f47,f48,f57,f58,f60,f86`;
}

function inferAStockCandidate(query) {
  const safeQuery = normalizeQuery(query);

  if (!/^\d{6}$/.test(safeQuery)) {
    return null;
  }

  if (/^(60|68|90|51|52|56|58|50|11|13)/.test(safeQuery)) {
    return {
      symbol: safeQuery,
      name: safeQuery,
      pinyin: "",
      quoteId: `1.${safeQuery}`,
      market: "沪A"
    };
  }

  if (/^(00|30|20|15|16|18|12)/.test(safeQuery)) {
    return {
      symbol: safeQuery,
      name: safeQuery,
      pinyin: "",
      quoteId: `0.${safeQuery}`,
      market: "深A"
    };
  }

  if (/^(43|83|87|88|92)/.test(safeQuery)) {
    return {
      symbol: safeQuery,
      name: safeQuery,
      pinyin: "",
      quoteId: `0.${safeQuery}`,
      market: "北A"
    };
  }

  return null;
}

async function fetchJson(url, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(url, {
    headers: {
      "User-Agent": "Mozilla/5.0"
    }
  });

  if (!response.ok) {
    throw new Error(`Upstream request failed with status ${response.status}`);
  }

  return response.json();
}

async function fetchJsonWithRetry(url, fetchImpl = globalThis.fetch, attempts = 3) {
  let lastError;

  for (let index = 0; index < attempts; index += 1) {
    try {
      return await fetchJson(url, fetchImpl);
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError;
}

export function createMarketDataService({ fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const cache = new Map();
  const ttlMs = 5 * 60 * 1000;

  function getCache(key, options = {}) {
    if (options.forceRefresh) {
      cache.delete(key);
      return null;
    }

    const item = cache.get(key);

    if (!item) {
      return null;
    }

    if (now() - item.time > ttlMs) {
      cache.delete(key);
      return null;
    }

    return item.value;
  }

  function setCache(key, value) {
    cache.set(key, {
      time: now(),
      value
    });

    return value;
  }

  async function searchStocks(query) {
    const safeQuery = normalizeQuery(query);

    if (!safeQuery) {
      throw new Error("Search query is required");
    }

    const cacheKey = `search:${safeQuery}`;
    const cached = getCache(cacheKey);

    if (cached) {
      return cached;
    }

    const payload = await fetchJsonWithRetry(buildSearchUrl(safeQuery), fetchImpl);
    return setCache(cacheKey, parseSearchResults(payload));
  }

  async function getDailyStockData(symbol, options = {}) {
    const safeSymbol = normalizeQuery(symbol);

    if (!safeSymbol) {
      throw new Error("Stock symbol is required");
    }

    const cacheKey = `daily:${safeSymbol}:${options.days || 160}`;
    const cached = getCache(cacheKey, options);

    if (cached) {
      return cached;
    }

    const directCandidate = inferAStockCandidate(safeSymbol);
    let results = [];

    try {
      results = await searchStocks(safeSymbol);
    } catch (error) {
      if (!directCandidate) {
        throw error;
      }
    }

    const best = pickBestSearchResult(safeSymbol.toUpperCase(), results) || directCandidate;

    if (!best) {
      const error = new Error(`Stock "${safeSymbol}" was not found`);
      error.code = "STOCK_NOT_FOUND";
      throw error;
    }

    let dailyData;

    try {
      const payload = await fetchJsonWithRetry(buildDailyUrl(best.quoteId, options.days || 160), fetchImpl);
      dailyData = parseDailyKlines(payload, best);
    } catch (error) {
      const fallbackPayload = await fetchJsonWithRetry(buildTencentDailyUrl(best.quoteId, options.days || 260), fetchImpl, 2);
      dailyData = parseTencentDailyKlines(fallbackPayload, best);
    }

    const quotePayload = await fetchJsonWithRetry(buildRealtimeQuoteUrl(best.quoteId), fetchImpl, 2).catch(() => null);
    const quote = parseRealtimeQuote(quotePayload, {
      ...best,
      symbol: dailyData.symbol || best.symbol,
      name: dailyData.name || best.name
    });
    const normalized = mergeRealtimeQuote(dailyData, quote);

    if (normalized.candles.length < 35) {
      const error = new Error("Not enough daily candles for analysis");
      error.code = "INSUFFICIENT_KLINES";
      throw error;
    }

    return setCache(cacheKey, {
      ...normalized,
      fetchedAt: new Date(now()).toISOString()
    });
  }

  async function getTrendCandidates(options = {}) {
    const cacheKey = "trend-candidates";
    const cached = getCache(cacheKey, options);

    if (cached) {
      return cached;
    }

    const payload = await fetchJsonWithRetry(buildTrendRankUrl(), fetchImpl);
    const items = parseTrendRankItems(payload).map((item, index) => ({
      ...item,
      turnoverRank: index + 1
    }));

    return setCache(cacheKey, {
      items,
      fetchedAt: new Date(now()).toISOString()
    });
  }

  return {
    getTrendCandidates,
    searchStocks,
    getDailyStockData
  };
}

function jsonResponse(status, body) {
  return {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    },
    body
  };
}

export function createAppHandler({
  marketDataService,
  qmtService,
  feishuService,
  liveStateStore = createLiveStateStore(),
  lifecycleStore = createLifecycleStore(),
  readStaticFile
}) {
  return async function handleRequest({ url }) {
    const requestUrl = new URL(url, "http://127.0.0.1");
    const method = arguments[0]?.method || "GET";
    const body = arguments[0]?.body || "";
    const forceRefresh = ["1", "true", "yes"].includes(
      String(requestUrl.searchParams.get("refresh") || "").toLowerCase()
    );

    try {
      if (requestUrl.pathname === "/api/health") {
        return jsonResponse(200, {
          status: "ok",
          service: "a-share-trading-system-site",
          timestamp: new Date().toISOString(),
          features: [
            "live-state",
            "live-evaluate",
            "strategies",
            "morning-brief",
            "review",
            "quant-dashboard"
          ]
        });
      }

      if (requestUrl.pathname === "/api/stock/search") {
        const query = normalizeQuery(requestUrl.searchParams.get("query"));

        if (!query) {
          return jsonResponse(400, {
            error: {
              code: "BAD_REQUEST",
              message: "query is required"
            }
          });
        }

        const items = await marketDataService.searchStocks(query);
        return jsonResponse(200, { items });
      }

      if (requestUrl.pathname === "/api/stock/daily") {
        const symbol = normalizeQuery(requestUrl.searchParams.get("symbol"));
        const days = Number(requestUrl.searchParams.get("days") || 160);

        if (!symbol) {
          return jsonResponse(400, {
            error: {
              code: "BAD_REQUEST",
              message: "symbol is required"
            }
          });
        }

        const result = await marketDataService.getDailyStockData(symbol, { days, forceRefresh });
        return jsonResponse(200, result);
      }

      if (requestUrl.pathname === "/api/stock/trend-candidates") {
        const result = await marketDataService.getTrendCandidates({ forceRefresh });
        return jsonResponse(200, result);
      }

      if (requestUrl.pathname === "/api/quant/dashboard") {
        if (method !== "POST") {
          return jsonResponse(405, {
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "POST is required"
            }
          });
        }

        const payload = body ? JSON.parse(body) : {};
        const result = buildQuantStrategyDashboard(payload);
        return jsonResponse(200, result);
      }

      if (requestUrl.pathname === "/api/live/state") {
        const result = await liveStateStore.load();
        return jsonResponse(200, result);
      }

      if (requestUrl.pathname === "/api/live/control") {
        if (method !== "POST") {
          return jsonResponse(405, {
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "POST is required"
            }
          });
        }

        const payload = body ? JSON.parse(body) : {};
        const result = await liveStateStore.update((state) => updateLiveControl(state, payload));
        return jsonResponse(200, result);
      }

      if (requestUrl.pathname === "/api/strategies") {
        return jsonResponse(200, {
          groups: getStrategyGroups(),
          items: listStrategies()
        });
      }

      if (requestUrl.pathname === "/api/strategy/evaluate") {
        if (method !== "POST") {
          return jsonResponse(405, {
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "POST is required"
            }
          });
        }

        const payload = body ? JSON.parse(body) : {};
        const result = evaluateStrategy(payload.strategy, payload.stock);
        return jsonResponse(200, result);
      }

      if (requestUrl.pathname === "/api/risk/approve") {
        if (method !== "POST") {
          return jsonResponse(405, {
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "POST is required"
            }
          });
        }

        const payload = body ? JSON.parse(body) : {};
        const state = payload.state || await liveStateStore.load();
        const result = approveRiskOrder({
          state,
          order: payload.order,
          context: payload.context
        });
        return jsonResponse(200, result);
      }

      if (requestUrl.pathname === "/api/live/evaluate") {
        if (method !== "POST") {
          return jsonResponse(405, {
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "POST is required"
            }
          });
        }

        const payload = body ? JSON.parse(body) : {};
        const state = await liveStateStore.load();
        const signal = evaluateStrategy(payload.strategy, payload.stock || {});
        const order = payload.order || {};
        const risk = approveRiskOrder({
          state,
          order,
          context: {
            ...(payload.context || {}),
            stock: payload.stock || payload.context?.stock || {}
          }
        });
        const alertRouter = createAlertRouter();
        const alert = alertRouter.mapRiskDecisionToAlert(risk, signal, payload.stock || {});
        const event = {
          level: alert.event.level,
          title: alert.event.title,
          message: alert.event.message,
          source: alert.event.source
        };

        const nextState = await liveStateStore.update((current) =>
          recordLiveEvaluation(current, {
            signal: {
              ...signal,
              symbol: payload.stock?.symbol,
              name: payload.stock?.name
            },
            risk,
            order: risk.decision === "approve" ? order : null,
            event
          })
        );

        return jsonResponse(200, {
          state: nextState,
          signal,
          risk,
          alert: alert.event
        });
      }

      if (requestUrl.pathname === "/api/review/trade_record") {
        if (method !== "POST") {
          return jsonResponse(405, {
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "POST is required"
            }
          });
        }

        const payload = body ? JSON.parse(body) : {};
        let records = [];

        if (payload.source === "csv") {
          records = loadTradeRecordsFromCsv(payload.text || "");
        } else {
          const state = payload.state || await liveStateStore.load();
          records = loadTradeRecordsFromLiveState(state);
        }

        return jsonResponse(200, {
          records,
          summary: summarizeTradeRecords(records)
        });
      }

      if (requestUrl.pathname === "/api/review/brinson") {
        if (method !== "POST") {
          return jsonResponse(405, {
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "POST is required"
            }
          });
        }

        const payload = body ? JSON.parse(body) : brinsonDemoPayload();
        const result = brinsonAttribution(payload);
        return jsonResponse(200, result);
      }

      if (requestUrl.pathname === "/api/review/walk_forward") {
        if (method !== "POST") {
          return jsonResponse(405, {
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "POST is required"
            }
          });
        }

        const payload = body ? JSON.parse(body) : {};
        const result = walkForwardAnalysis({
          candles: payload.candles || [],
          paramGrid: payload.paramGrid,
          trainWindow: payload.trainWindow,
          testWindow: payload.testWindow,
          riskFree: payload.riskFree
        });
        return jsonResponse(200, result);
      }

      if (requestUrl.pathname === "/api/review/lifecycle") {
        const registry = await lifecycleStore.load();
        return jsonResponse(200, summarizeLifecycle(registry));
      }

      if (requestUrl.pathname === "/api/review/lifecycle/evaluate") {
        if (method !== "POST") {
          return jsonResponse(405, {
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "POST is required"
            }
          });
        }

        const payload = body ? JSON.parse(body) : {};
        const updated = await lifecycleStore.update((current) => {
          let next = current;

          if (payload.register?.name) {
            next = registerStrategy(
              next,
              payload.register.name,
              payload.register.description || "",
              payload.register.stage || "incubating"
            );
          }

          if (payload.kpi?.name) {
            next = updateStrategyKpi(next, payload.kpi.name, payload.kpi.patch || {});
          }

          return next;
        });
        const evaluated = evaluateLifecycle(updated);

        if (evaluated.migrations.length) {
          await lifecycleStore.save(evaluated.registry);
        }

        return jsonResponse(200, {
          registry: summarizeLifecycle(evaluated.registry),
          migrations: evaluated.migrations
        });
      }

      if (requestUrl.pathname === "/api/morning/brief") {
        if (method !== "POST") {
          return jsonResponse(405, {
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "POST is required"
            }
          });
        }

        const payload = body ? JSON.parse(body) : {};
        const dashboard = buildQuantStrategyDashboard(payload);
        return jsonResponse(200, {
          ...dashboard,
          generatedAt: new Date().toISOString()
        });
      }

      if (requestUrl.pathname === "/api/qmt/positions") {
        if (!qmtService) {
          return jsonResponse(501, {
            error: {
              code: "QMT_NOT_ENABLED",
              message: "QMT service is not configured"
            }
          });
        }

        const result = await qmtService.getPositions();
        return jsonResponse(200, result);
      }

      if (requestUrl.pathname === "/api/qmt/config") {
        if (!qmtService) {
          return jsonResponse(501, {
            error: {
              code: "QMT_NOT_ENABLED",
              message: "QMT service is not configured"
            }
          });
        }

        if (method === "GET") {
          const result = await qmtService.getConfig();
          return jsonResponse(200, result);
        }

        if (method === "POST") {
          const payload = body ? JSON.parse(body) : {};
          const result = await qmtService.saveConfig(payload);
          return jsonResponse(200, result);
        }
      }

      if (requestUrl.pathname === "/api/feishu/config") {
        if (!feishuService) {
          return jsonResponse(501, {
            error: {
              code: "FEISHU_NOT_ENABLED",
              message: "Feishu service is not configured"
            }
          });
        }

        if (method === "GET") {
          const result = await feishuService.getConfig();
          return jsonResponse(200, result);
        }

        if (method === "POST") {
          const payload = body ? JSON.parse(body) : {};
          const result = await feishuService.saveConfig(payload);
          return jsonResponse(200, result);
        }
      }

      if (requestUrl.pathname === "/api/feishu/message") {
        if (!feishuService) {
          return jsonResponse(501, {
            error: {
              code: "FEISHU_NOT_ENABLED",
              message: "Feishu service is not configured"
            }
          });
        }

        if (method === "POST") {
          const payload = body ? JSON.parse(body) : {};
          const result = await feishuService.sendMessage(payload);
          return jsonResponse(200, result);
        }
      }

      if (requestUrl.pathname === "/api/feishu/test") {
        if (!feishuService) {
          return jsonResponse(501, {
            error: {
              code: "FEISHU_NOT_ENABLED",
              message: "Feishu service is not configured"
            }
          });
        }

        if (method === "POST") {
          const result = await feishuService.sendMessage({
            title: "飞书机器人测试",
            lines: [
              "这是一条测试消息，用于验证机器人 webhook 与签名配置是否可用。",
              "如果你收到这条消息，说明当前飞书机器人发送链路已打通。"
            ]
          });
          return jsonResponse(200, result);
        }
      }

      if (requestUrl.pathname.startsWith("/api/")) {
        return jsonResponse(404, {
          error: {
            code: "API_NOT_FOUND",
            message: `Unknown API route: ${requestUrl.pathname}`
          }
        });
      }

      return readStaticFile(requestUrl.pathname);
    } catch (error) {
      if (error?.code === "STOCK_NOT_FOUND") {
        return jsonResponse(404, {
          error: {
            code: "STOCK_NOT_FOUND",
            message: error.message
          }
        });
      }

      if (error?.code === "INSUFFICIENT_KLINES") {
        return jsonResponse(422, {
          error: {
            code: "INSUFFICIENT_KLINES",
            message: error.message
          }
        });
      }

      if (
        error?.code === "QMT_CONFIG_INVALID" ||
        error?.code === "QMT_BRIDGE_FAILED" ||
        error?.code === "QMT_BRIDGE_PROCESS_ERROR"
      ) {
        return jsonResponse(error?.code === "QMT_CONFIG_INVALID" ? 400 : 502, {
          error: {
            code: error.code,
            message: error.message
          }
        });
      }

      if (
        error?.code === "FEISHU_CONFIG_INVALID" ||
        error?.code === "FEISHU_DISABLED"
      ) {
        return jsonResponse(400, {
          error: {
            code: error.code,
            message: error.message
          }
        });
      }

      if (error?.code === "STRATEGY_NOT_FOUND") {
        return jsonResponse(404, {
          error: {
            code: error.code,
            message: error.message
          }
        });
      }

      return jsonResponse(502, {
        error: {
          code: "UPSTREAM_ERROR",
          message: error?.message || "upstream error"
        }
      });
    }
  };
}
