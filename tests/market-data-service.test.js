import test from "node:test";
import assert from "node:assert/strict";
import {
  createMarketDataService,
  createAppHandler,
  deriveMarketHeatFromRankItems,
  filterTrendCandidates,
  parseImportedSymbols,
  parseTrendRankItems,
  parseRealtimeQuote,
  parseSearchResults,
  pickBestSearchResult,
  parseDailyKlines,
  parseTencentDailyKlines
} from "../src/market-data-service.js";
import { createHttpsJsonFetch } from "../src/https-json-fetch.js";

function buildCandles({ length = 130, start = 20, drift = 0.1, curve = 0, volumeStart = 1000000, volumeDrift = 10000 }) {
  return Array.from({ length }, (_, index) => {
    const close = start + drift * index + curve * index * index;
    return {
      time: `2026-01-${String((index % 28) + 1).padStart(2, "0")}`,
      open: Number((close - 0.1).toFixed(2)),
      high: Number((close + 0.4).toFixed(2)),
      low: Number((close - 0.4).toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: Math.max(1, Math.round(volumeStart + volumeDrift * index))
    };
  });
}

test("parseSearchResults keeps only A-share quote candidates", () => {
  const payload = {
    QuotationCodeTable: {
      Data: [
        {
          Code: "600519",
          Name: "贵州茅台",
          PinYin: "GZMT",
          QuoteID: "1.600519",
          SecurityTypeName: "沪A",
          Classify: "AStock",
          MktNum: "1"
        },
        {
          Code: "00700",
          Name: "腾讯控股",
          QuoteID: "116.00700",
          SecurityTypeName: "港股",
          Classify: "HKStock",
          MktNum: "116"
        }
      ]
    }
  };

  const result = parseSearchResults(payload);

  assert.equal(result.length, 1);
  assert.deepEqual(result[0], {
    symbol: "600519",
    name: "贵州茅台",
    pinyin: "GZMT",
    quoteId: "1.600519",
    market: "沪A"
  });
});

test("createHttpsJsonFetch falls back after fetch socket failures", async () => {
  const calls = [];
  const fetchImpl = async () => {
    throw new TypeError("fetch failed");
  };
  const requestImpl = (url, options, callback) => {
    calls.push({ url, options });
    const response = {
      statusCode: 200,
      headers: { "content-type": "application/json" },
      setEncoding() {},
      on(event, handler) {
        if (event === "data") {
          handler('{"ok":true}');
        }

        if (event === "end") {
          handler();
        }
      }
    };

    callback(response);

    return {
      on() {},
      setTimeout() {},
      end() {}
    };
  };
  const jsonFetch = createHttpsJsonFetch({ fetchImpl, requestImpl });
  const response = await jsonFetch("https://example.test/data");

  assert.equal(response.ok, true);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.headers["User-Agent"], "Mozilla/5.0");
});

test("createAppHandler builds quant strategy dashboard from posted sectors and candidates", async () => {
  const handler = createAppHandler({
    marketDataService: {
      async getDailyStockData() {
        throw new Error("should not be called");
      },
      async searchStocks() {
        throw new Error("should not be called");
      }
    },
    readStaticFile: async () => {
      throw new Error("should not be called");
    }
  });

  const response = await handler({
    url: "/api/quant/dashboard",
    method: "POST",
    body: JSON.stringify({
      capital: 500000,
      marketMode: "均衡",
      sectors: [
        { name: "AI算力", memberCount: 42, candles: buildCandles({ start: 18, drift: 0.14, curve: 0.0018, volumeDrift: 30000 }) },
        { name: "银行", memberCount: 36, candles: buildCandles({ start: 10, drift: 0.03, curve: 0, volumeDrift: 2000 }) }
      ],
      candidates: [
        { symbol: "300001", name: "强势科技", sector: "AI算力", candles: buildCandles({ start: 18, drift: 0.16, curve: 0.0015, volumeDrift: 22000 }) },
        { symbol: "600001", name: "低波价值", sector: "银行", candles: buildCandles({ start: 12, drift: 0.03, curve: 0, volumeDrift: 3000 }) }
      ]
    })
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.topSectors[0].name, "AI算力");
  assert.equal(response.body.picks[0].symbol, "300001");
  assert.match(response.body.summary, /板块|多因子|风险预算/);
});

test("pickBestSearchResult prefers exact code matches", () => {
  const result = pickBestSearchResult("600519", [
    { symbol: "60051", name: "测试A", pinyin: "CSA", quoteId: "1.60051", market: "沪A" },
    { symbol: "600519", name: "贵州茅台", pinyin: "GZMT", quoteId: "1.600519", market: "沪A" }
  ]);

  assert.equal(result?.symbol, "600519");
});

test("parseDailyKlines returns normalized candles and metadata", () => {
  const payload = {
    data: {
      code: "600519",
      name: "贵州茅台",
      market: 1,
      klines: [
        "2026-05-06,1600.00,1612.00,1618.00,1592.00,32000,5120000000.00,1.65",
        "2026-05-07,1612.00,1628.50,1635.00,1608.00,35100,5630000000.00,1.72"
      ]
    }
  };

  const result = parseDailyKlines(payload, { quoteId: "1.600519", market: "沪A" });

  assert.equal(result.symbol, "600519");
  assert.equal(result.name, "贵州茅台");
  assert.equal(result.latestClose, 1628.5);
  assert.deepEqual(result.candles[0], {
    time: "2026-05-06",
    open: 1600,
    close: 1612,
    high: 1618,
    low: 1592,
    volume: 32000
  });
});

test("parseTencentDailyKlines returns normalized fallback candles", () => {
  const result = parseTencentDailyKlines({
    code: 0,
    data: {
      sz002463: {
        qfqday: [
          ["2026-06-10", "120.00", "123.00", "124.00", "119.00", "100000.000"],
          ["2026-06-11", "123.00", "125.20", "126.00", "122.50", "110000.000"]
        ]
      }
    }
  }, { symbol: "002463", name: "沪电股份", quoteId: "0.002463", market: "深A" });

  assert.equal(result.symbol, "002463");
  assert.equal(result.name, "沪电股份");
  assert.equal(result.latestClose, 125.2);
  assert.equal(result.source, "tencent");
  assert.deepEqual(result.candles.at(-1), {
    time: "2026-06-11",
    open: 123,
    close: 125.2,
    high: 126,
    low: 122.5,
    volume: 110000
  });
});

test("parseRealtimeQuote normalizes Eastmoney quote snapshot", () => {
  const result = parseRealtimeQuote({
    data: {
      f43: 10871,
      f44: 11136,
      f45: 10518,
      f46: 10583,
      f47: 558376,
      f57: "002463",
      f58: "沪电股份",
      f86: 1778225682
    }
  }, { quoteId: "0.002463", market: "深A" });

  assert.deepEqual(result, {
    symbol: "002463",
    name: "沪电股份",
    quoteId: "0.002463",
    market: "深A",
    price: 108.71,
    open: 105.83,
    high: 111.36,
    low: 105.18,
    volume: 558376,
    quoteTime: "2026-05-08T07:34:42.000Z",
    quoteDate: "2026-05-08"
  });
});

test("getDailyStockData appends realtime quote when daily kline is stale", async () => {
  const requestedUrls = [];
  const service = createMarketDataService({
    now: () => 1,
    async fetchImpl(url) {
      requestedUrls.push(url);

      if (url.includes("suggest/get")) {
        return {
          ok: true,
          async json() {
            return {
              QuotationCodeTable: {
                Data: [
                  {
                    Code: "002463",
                    Name: "沪电股份",
                    PinYin: "HDGF",
                    QuoteID: "0.002463",
                    SecurityTypeName: "深A",
                    Classify: "AStock",
                    MktNum: "0"
                  }
                ]
              }
            };
          }
        };
      }

      if (url.includes("/api/qt/stock/kline/get")) {
        return {
          ok: true,
          async json() {
            return {
              data: {
                code: "002463",
                name: "沪电股份",
                klines: Array.from({ length: 35 }, (_, index) => {
                  const day = String(index + 1).padStart(2, "0");
                  return `2026-04-${day},100.00,101.00,102.00,99.00,1000`;
                })
              }
            };
          }
        };
      }

      if (url.includes("/api/qt/stock/get")) {
        return {
          ok: true,
          async json() {
            return {
              data: {
                f43: 10871,
                f44: 11136,
                f45: 10518,
                f46: 10583,
                f47: 558376,
                f57: "002463",
                f58: "沪电股份",
                f86: 1778225682
              }
            };
          }
        };
      }

      throw new Error(`Unexpected URL: ${url}`);
    }
  });

  const result = await service.getDailyStockData("沪电股份", { days: 160 });

  assert.equal(result.latestClose, 108.71);
  assert.equal(result.asOfDate, "2026-05-08");
  assert.equal(result.quoteTime, "2026-05-08T07:34:42.000Z");
  assert.equal(result.candles.at(-1).time, "2026-05-08");
  assert.equal(result.candles.at(-1).close, 108.71);
  assert.equal(requestedUrls.some((url) => url.includes("/api/qt/stock/get")), true);
});

test("getDailyStockData forceRefresh bypasses cached daily payloads", async () => {
  let klineRequests = 0;
  const service = createMarketDataService({
    now: () => 1,
    async fetchImpl(url) {
      if (url.includes("suggest/get")) {
        return {
          ok: true,
          async json() {
            return {
              QuotationCodeTable: {
                Data: [
                  {
                    Code: "002463",
                    Name: "HDGF",
                    PinYin: "HDGF",
                    QuoteID: "0.002463",
                    SecurityTypeName: "SZ",
                    Classify: "AStock",
                    MktNum: "0"
                  }
                ]
              }
            };
          }
        };
      }

      if (url.includes("/api/qt/stock/kline/get")) {
        klineRequests += 1;
        const close = 100 + klineRequests;

        return {
          ok: true,
          async json() {
            return {
              data: {
                code: "002463",
                name: "HDGF",
                klines: Array.from({ length: 35 }, (_, index) => {
                  const day = String(index + 1).padStart(2, "0");
                  return `2026-04-${day},100.00,${close.toFixed(2)},102.00,99.00,1000`;
                })
              }
            };
          }
        };
      }

      if (url.includes("/api/qt/stock/get")) {
        return {
          ok: true,
          async json() {
            return { data: null };
          }
        };
      }

      throw new Error(`Unexpected URL: ${url}`);
    }
  });

  const cached = await service.getDailyStockData("002463", { days: 160 });
  const reused = await service.getDailyStockData("002463", { days: 160 });
  const refreshed = await service.getDailyStockData("002463", { days: 160, forceRefresh: true });

  assert.equal(cached.latestClose, 101);
  assert.equal(reused.latestClose, 101);
  assert.equal(refreshed.latestClose, 102);
  assert.equal(klineRequests, 2);
});

test("getDailyStockData falls back to direct secid for six digit A-share codes", async () => {
  const requestedUrls = [];
  const service = createMarketDataService({
    now: () => 1,
    async fetchImpl(url) {
      requestedUrls.push(url);

      if (url.includes("suggest/get")) {
        return {
          ok: true,
          async json() {
            return { QuotationCodeTable: { Data: [] } };
          }
        };
      }

      if (url.includes("/api/qt/stock/kline/get")) {
        assert.match(url, /secid=0\.002463/);
        return {
          ok: true,
          async json() {
            return {
              data: {
                code: "002463",
                name: "沪电股份",
                klines: Array.from({ length: 35 }, (_, index) => {
                  const day = String(index + 1).padStart(2, "0");
                  return `2026-04-${day},100.00,101.00,102.00,99.00,1000`;
                })
              }
            };
          }
        };
      }

      if (url.includes("/api/qt/stock/get")) {
        return {
          ok: true,
          async json() {
            return {
              data: {
                f43: 10100,
                f44: 10200,
                f45: 9900,
                f46: 10000,
                f47: 1000,
                f57: "002463",
                f58: "沪电股份",
                f86: 1778225682
              }
            };
          }
        };
      }

      throw new Error(`Unexpected URL: ${url}`);
    }
  });

  const result = await service.getDailyStockData("002463", { days: 160 });

  assert.equal(result.symbol, "002463");
  assert.equal(result.quoteId, "0.002463");
  assert.equal(result.name, "沪电股份");
  assert.equal(requestedUrls.some((url) => url.includes("suggest/get")), true);
});

test("getDailyStockData can analyze six digit codes when search fetch fails", async () => {
  const requestedUrls = [];
  const service = createMarketDataService({
    now: () => 1,
    async fetchImpl(url) {
      requestedUrls.push(url);

      if (url.includes("suggest/get")) {
        throw new Error("fetch failed");
      }

      if (url.includes("/api/qt/stock/kline/get")) {
        assert.match(url, /secid=0\.002463/);
        return {
          ok: true,
          async json() {
            return {
              data: {
                code: "002463",
                name: "沪电股份",
                klines: Array.from({ length: 35 }, (_, index) => {
                  const day = String(index + 1).padStart(2, "0");
                  return `2026-04-${day},100.00,101.00,102.00,99.00,1000`;
                })
              }
            };
          }
        };
      }

      if (url.includes("/api/qt/stock/get")) {
        return {
          ok: true,
          async json() {
            return { data: null };
          }
        };
      }

      throw new Error(`Unexpected URL: ${url}`);
    }
  });

  const result = await service.getDailyStockData("002463", { days: 160 });

  assert.equal(result.symbol, "002463");
  assert.equal(result.quoteId, "0.002463");
  assert.equal(result.latestClose, 101);
  assert.equal(requestedUrls.some((url) => url.includes("suggest/get")), true);
});

test("getDailyStockData falls back to Tencent klines when Eastmoney daily fetch fails", async () => {
  const requestedUrls = [];
  const service = createMarketDataService({
    now: () => 1,
    async fetchImpl(url) {
      requestedUrls.push(url);

      if (url.includes("suggest/get")) {
        return {
          ok: true,
          async json() {
            return {
              QuotationCodeTable: {
                Data: [
                  {
                    Code: "002463",
                    Name: "沪电股份",
                    PinYin: "HDGF",
                    QuoteID: "0.002463",
                    SecurityTypeName: "深A",
                    Classify: "AStock",
                    MktNum: "0"
                  }
                ]
              }
            };
          }
        };
      }

      if (url.includes("push2his.eastmoney.com")) {
        throw new Error("socket hang up");
      }

      if (url.includes("web.ifzq.gtimg.cn")) {
        return {
          ok: true,
          async json() {
            return {
              code: 0,
              data: {
                sz002463: {
                  qfqday: Array.from({ length: 40 }, (_, index) => {
                    const day = String((index % 28) + 1).padStart(2, "0");
                    return [`2026-06-${day}`, "120.00", `${121 + index / 10}`, `${122 + index / 10}`, "119.00", "100000.000"];
                  })
                }
              }
            };
          }
        };
      }

      if (url.includes("/api/qt/stock/get")) {
        return {
          ok: true,
          async json() {
            return { data: null };
          }
        };
      }

      throw new Error(`Unexpected URL: ${url}`);
    }
  });

  const result = await service.getDailyStockData("002463", { days: 160, forceRefresh: true });

  assert.equal(result.source, "tencent");
  assert.equal(result.asOfDate, "2026-06-12");
  assert.equal(result.candles.length, 40);
  assert.equal(requestedUrls.some((url) => url.includes("web.ifzq.gtimg.cn")), true);
});

test("parseImportedSymbols deduplicates comma and newline separated symbols", () => {
  const text = "600519, 000858\n600519\n 贵州茅台 \n\n 300750";

  const result = parseImportedSymbols(text);

  assert.deepEqual(result, ["600519", "000858", "贵州茅台", "300750"]);
});

test("parseTrendRankItems normalizes quote ranking rows", () => {
  const payload = {
    data: {
      diff: [
        {
          f12: "600519",
          f14: "贵州茅台",
          f2: 1685.22,
          f6: 5123456789,
          f20: 212345678901,
          f8: 3.26
        },
        {
          f12: "300750",
          f14: "宁德时代",
          f2: 255.18,
          f6: 3987654321,
          f20: 102345678901,
          f8: 2.14
        }
      ]
    }
  };

  const result = parseTrendRankItems(payload);

  assert.equal(result.length, 2);
  assert.deepEqual(result[0], {
    symbol: "600519",
    name: "贵州茅台",
    price: 1685.22,
    turnover: 5123456789,
    marketCap: 212345678901,
    changePercent: 3.26
  });
});

test("filterTrendCandidates keeps high-turnover large-cap bullish stocks only", () => {
  const result = filterTrendCandidates([
    {
      symbol: "600519",
      name: "贵州茅台",
      technicalScore: 90,
      turnoverRank: 12,
      marketCap: 212345678901
    },
    {
      symbol: "300750",
      name: "宁德时代",
      technicalScore: 79,
      turnoverRank: 8,
      marketCap: 302345678901
    },
    {
      symbol: "002594",
      name: "比亚迪",
      technicalScore: 87,
      turnoverRank: 132,
      marketCap: 702345678901
    },
    {
      symbol: "603986",
      name: "兆易创新",
      technicalScore: 91,
      turnoverRank: 24,
      marketCap: 8234567890
    }
  ]);

  assert.deepEqual(result.map((item) => item.symbol), ["600519"]);
});

test("filterTrendCandidates keeps hot bullish trend stocks only", () => {
  const result = filterTrendCandidates([
    {
      symbol: "600519",
      name: "hot bull",
      technicalScore: 90,
      trendState: "多头趋势",
      hotScore: 82,
      turnoverRank: 12,
      marketCap: 212345678901
    },
    {
      symbol: "300750",
      name: "hot but not bull",
      technicalScore: 91,
      trendState: "震荡偏强",
      hotScore: 86,
      turnoverRank: 8,
      marketCap: 302345678901
    },
    {
      symbol: "002594",
      name: "bull but cold",
      technicalScore: 87,
      trendState: "多头趋势",
      hotScore: 58,
      turnoverRank: 32,
      marketCap: 702345678901
    },
    {
      symbol: "603986",
      name: "too small",
      technicalScore: 91,
      trendState: "多头趋势",
      hotScore: 88,
      turnoverRank: 24,
      marketCap: 8234567890
    }
  ]);

  assert.deepEqual(result.map((item) => item.symbol), ["600519"]);
});

test("deriveMarketHeatFromRankItems turns latest ranking data into market input values", () => {
  const heat = deriveMarketHeatFromRankItems([
    { symbol: "600001", changePercent: 4.2, turnover: 6000000000, turnoverRank: 1, hotScore: 92 },
    { symbol: "600002", changePercent: 2.1, turnover: 5000000000, turnoverRank: 2, hotScore: 78 },
    { symbol: "600003", changePercent: -1.6, turnover: 3000000000, turnoverRank: 3, hotScore: 30 },
    { symbol: "600004", changePercent: 0.8, turnover: 2000000000, turnoverRank: 4, hotScore: 62 }
  ]);

  assert.equal(heat.source, "eastmoney-rank");
  assert.equal(heat.inputs.turnover > 50, true);
  assert.equal(heat.inputs.breadth > 50, true);
  assert.equal(heat.inputs.trend > 50, true);
  assert.equal(heat.hotStockCount, 3);
  assert.equal(heat.upCount, 3);
});

test("createAppHandler returns 400 when stock daily symbol is missing", async () => {
  const handler = createAppHandler({
    marketDataService: {
      async getDailyStockData() {
        throw new Error("should not be called");
      },
      async searchStocks() {
        throw new Error("should not be called");
      }
    },
    readStaticFile: async () => {
      throw new Error("should not be called");
    }
  });

  const response = await handler({ url: "/api/stock/daily" });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, "BAD_REQUEST");
});

test("createAppHandler returns health status", async () => {
  const handler = createAppHandler({
    marketDataService: {
      async getDailyStockData() {
        throw new Error("should not be called");
      },
      async searchStocks() {
        throw new Error("should not be called");
      }
    },
    readStaticFile: async () => {
      throw new Error("should not be called");
    }
  });

  const response = await handler({ url: "/api/health" });

  assert.equal(response.status, 200);
  assert.equal(response.body.status, "ok");
  assert.equal(response.body.service, "a-share-trading-system-site");
});

test("createAppHandler returns normalized daily payload", async () => {
  const handler = createAppHandler({
    marketDataService: {
      async getDailyStockData(symbol) {
        assert.equal(symbol, "600519");
        return {
          symbol: "600519",
          name: "贵州茅台",
          quoteId: "1.600519",
          market: "沪A",
          latestClose: 1628.5,
          candles: [{ time: "2026-05-07", open: 1612, close: 1628.5, high: 1635, low: 1608, volume: 35100 }]
        };
      },
      async searchStocks() {
        throw new Error("should not be called");
      }
    },
    readStaticFile: async () => {
      throw new Error("should not be called");
    }
  });

  const response = await handler({ url: "/api/stock/daily?symbol=600519" });

  assert.equal(response.status, 200);
  assert.equal(response.body.symbol, "600519");
  assert.equal(response.body.candles.length, 1);
});

test("createAppHandler passes refresh flag to daily and trend candidate services", async () => {
  const calls = [];
  const handler = createAppHandler({
    marketDataService: {
      async getDailyStockData(symbol, options) {
        calls.push({ type: "daily", symbol, options });
        return {
          symbol,
          name: "HDGF",
          quoteId: "0.002463",
          market: "SZ",
          latestClose: 101,
          candles: [{ time: "2026-05-08", open: 100, close: 101, high: 102, low: 99, volume: 1000 }]
        };
      },
      async searchStocks() {
        throw new Error("should not be called");
      },
      async getTrendCandidates(options) {
        calls.push({ type: "trend", options });
        return { items: [] };
      }
    },
    readStaticFile: async () => {
      throw new Error("should not be called");
    }
  });

  const dailyResponse = await handler({ url: "/api/stock/daily?symbol=002463&days=220&refresh=1" });
  const trendResponse = await handler({ url: "/api/stock/trend-candidates?refresh=1" });

  assert.equal(dailyResponse.status, 200);
  assert.equal(trendResponse.status, 200);
  assert.deepEqual(calls, [
    { type: "daily", symbol: "002463", options: { days: 220, forceRefresh: true } },
    { type: "trend", options: { forceRefresh: true } }
  ]);
});

test("createAppHandler maps stock-not-found errors to 404", async () => {
  const handler = createAppHandler({
    marketDataService: {
      async getDailyStockData() {
        const error = new Error("not found");
        error.code = "STOCK_NOT_FOUND";
        throw error;
      },
      async searchStocks() {
        throw new Error("should not be called");
      }
    },
    readStaticFile: async () => {
      throw new Error("should not be called");
    }
  });

  const response = await handler({ url: "/api/stock/daily?symbol=unknown" });

  assert.equal(response.status, 404);
  assert.equal(response.body.error.code, "STOCK_NOT_FOUND");
});

test("createAppHandler returns qmt positions through qmt service", async () => {
  const handler = createAppHandler({
    marketDataService: {
      async getDailyStockData() {
        throw new Error("should not be called");
      },
      async searchStocks() {
        throw new Error("should not be called");
      }
    },
    qmtService: {
      async getPositions() {
        return {
          positions: [
            {
              symbol: "600519",
              name: "贵州茅台",
              volume: 500
            }
          ]
        };
      }
    },
    readStaticFile: async () => {
      throw new Error("should not be called");
    }
  });

  const response = await handler({ url: "/api/qmt/positions" });

  assert.equal(response.status, 200);
  assert.equal(response.body.positions[0].symbol, "600519");
});

test("createAppHandler returns trend candidate list through market data service", async () => {
  const handler = createAppHandler({
    marketDataService: {
      async getDailyStockData() {
        throw new Error("should not be called");
      },
      async searchStocks() {
        throw new Error("should not be called");
      },
      async getTrendCandidates() {
        return {
          items: [
            {
              symbol: "600519",
              name: "贵州茅台",
              technicalScore: 90,
              turnoverRank: 12,
              marketCap: 212345678901
            }
          ]
        };
      }
    },
    readStaticFile: async () => {
      throw new Error("should not be called");
    }
  });

  const response = await handler({ url: "/api/stock/trend-candidates" });

  assert.equal(response.status, 200);
  assert.equal(response.body.items[0].symbol, "600519");
});

test("createAppHandler returns qmt config through qmt service", async () => {
  const handler = createAppHandler({
    marketDataService: {
      async getDailyStockData() {
        throw new Error("should not be called");
      },
      async searchStocks() {
        throw new Error("should not be called");
      }
    },
    qmtService: {
      async getPositions() {
        throw new Error("should not be called");
      },
      async getConfig() {
        return {
          userdataDir: "D:\\QMT\\userdata_mini",
          accountId: "12345678",
          pythonPath: "python",
          accountType: "stock"
        };
      }
    },
    readStaticFile: async () => {
      throw new Error("should not be called");
    }
  });

  const response = await handler({ url: "/api/qmt/config", method: "GET" });

  assert.equal(response.status, 200);
  assert.equal(response.body.accountId, "12345678");
});

test("createAppHandler saves qmt config through qmt service", async () => {
  const calls = [];
  const handler = createAppHandler({
    marketDataService: {
      async getDailyStockData() {
        throw new Error("should not be called");
      },
      async searchStocks() {
        throw new Error("should not be called");
      }
    },
    qmtService: {
      async getPositions() {
        throw new Error("should not be called");
      },
      async getConfig() {
        throw new Error("should not be called");
      },
      async saveConfig(config) {
        calls.push(config);
        return config;
      }
    },
    readStaticFile: async () => {
      throw new Error("should not be called");
    }
  });

  const response = await handler({
    url: "/api/qmt/config",
    method: "POST",
    body: JSON.stringify({
      userdataDir: "D:\\QMT\\userdata_mini",
      accountId: "12345678",
      pythonPath: "python",
      accountType: "stock"
    })
  });

  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].accountId, "12345678");
});

test("createAppHandler returns feishu config through feishu service", async () => {
  const handler = createAppHandler({
    marketDataService: {
      async getDailyStockData() {
        throw new Error("should not be called");
      },
      async searchStocks() {
        throw new Error("should not be called");
      }
    },
    feishuService: {
      async getConfig() {
        return {
          webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/test",
          keyword: "策略提醒",
          enabled: true,
          autoAlertEnabled: true
        };
      }
    },
    readStaticFile: async () => {
      throw new Error("should not be called");
    }
  });

  const response = await handler({ url: "/api/feishu/config", method: "GET" });

  assert.equal(response.status, 200);
  assert.equal(response.body.keyword, "策略提醒");
});

test("createAppHandler sends feishu message through feishu service", async () => {
  const calls = [];
  const handler = createAppHandler({
    marketDataService: {
      async getDailyStockData() {
        throw new Error("should not be called");
      },
      async searchStocks() {
        throw new Error("should not be called");
      }
    },
    feishuService: {
      async sendMessage(payload) {
        calls.push(payload);
        return { delivered: true };
      }
    },
    readStaticFile: async () => {
      throw new Error("should not be called");
    }
  });

  const response = await handler({
    url: "/api/feishu/message",
    method: "POST",
    body: JSON.stringify({
      title: "持仓异动提醒",
      lines: ["贵州茅台 -> 减仓保护"]
    })
  });

  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].title, "持仓异动提醒");
});

test("createAppHandler sends feishu test message through feishu service", async () => {
  const calls = [];
  const handler = createAppHandler({
    marketDataService: {
      async getDailyStockData() {
        throw new Error("should not be called");
      },
      async searchStocks() {
        throw new Error("should not be called");
      }
    },
    feishuService: {
      async sendMessage(payload) {
        calls.push(payload);
        return { delivered: true };
      }
    },
    readStaticFile: async () => {
      throw new Error("should not be called");
    }
  });

  const response = await handler({
    url: "/api/feishu/test",
    method: "POST"
  });

  assert.equal(response.status, 200);
  assert.equal(calls[0].title, "飞书机器人测试");
});
