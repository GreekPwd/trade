import { sampleCandles, watchlist as defaultWatchlist } from "./sample-market.js";

export const MOCK_MARKET_DATA = {
  source: "mock",
  provider: "mock",
  realtime: false,
  asOf: "2026-05-09",
  notice: "当前为 mock 非实时行情，用于网站、策略和 QMT 桥接流程验证。登录 QMT 后再接入实时行情。"
};

function normalize(value) {
  return String(value || "").trim().toUpperCase();
}

function inferExchange(symbol) {
  if (/^(6|9)\d{5}$/.test(symbol)) {
    return "SH";
  }
  if (/^(0|2|3)\d{5}$/.test(symbol)) {
    return "SZ";
  }
  if (/^(4|8)\d{5}$/.test(symbol)) {
    return "BJ";
  }
  return "";
}

function createStockNotFound(query, supported = defaultWatchlist) {
  const error = new Error(`未找到股票：${query}。当前支持 ${supported.map((entry) => `${entry.name}(${entry.symbol})`).join("、")}，或输入 6 位 A 股代码尝试外部行情。`);
  error.code = "STOCK_NOT_FOUND";
  return error;
}

export function resolveStock(watchlist, query) {
  const raw = String(query || "").trim();
  const normalized = normalize(raw);
  if (!normalized) {
    return watchlist[0];
  }

  const fromList = watchlist.find((entry) => {
    const symbol = normalize(entry.symbol);
    const codeWithExchange = normalize(`${entry.exchange}${entry.symbol}`);
    const exchangeSuffix = normalize(`${entry.symbol}.${entry.exchange}`);
    const name = String(entry.name || "").trim();

    return symbol === normalized ||
      codeWithExchange === normalized ||
      exchangeSuffix === normalized ||
      name === raw ||
      name.includes(raw);
  });

  if (fromList) {
    return fromList;
  }

  const match = normalized.match(/(?:SH|SZ|BJ)?(\d{6})(?:\.(SH|SZ|BJ))?/);
  if (!match) {
    return null;
  }

  const symbol = match[1];
  return {
    symbol,
    name: symbol,
    sector: "外部行情",
    exchange: match[2] || inferExchange(symbol)
  };
}

function ensureEnoughCandles(snapshot) {
  if (!snapshot?.candles || snapshot.candles.length < 35) {
    throw new Error("行情数据不足，至少需要 35 根日线才能生成技术分析。");
  }
  return snapshot;
}

export function createMockProvider({
  candles = sampleCandles,
  watchlist = defaultWatchlist
} = {}) {
  return {
    mode: "mock",
    watchlist,
    async getSnapshot(query) {
      const item = resolveStock(watchlist, query);
      if (!item || !candles[item.symbol]) {
        throw createStockNotFound(query, watchlist);
      }

      return {
        item,
        candles: candles[item.symbol],
        marketData: MOCK_MARKET_DATA
      };
    }
  };
}

function eastmoneySecId(item) {
  const exchange = item.exchange || inferExchange(item.symbol);
  return `${exchange === "SH" ? "1" : "0"}.${item.symbol}`;
}

function parseEastmoneyKline(line) {
  const [time, open, close, high, low, volume] = String(line).split(",");
  return {
    time,
    open: Number(open),
    close: Number(close),
    high: Number(high),
    low: Number(low),
    volume: Number(volume)
  };
}

function assertFiniteCandles(candles) {
  return candles.filter((item) =>
    item.time &&
    Number.isFinite(item.open) &&
    Number.isFinite(item.close) &&
    Number.isFinite(item.high) &&
    Number.isFinite(item.low) &&
    Number.isFinite(item.volume)
  );
}

export function createEastmoneyProvider({
  fetchImpl = globalThis.fetch,
  watchlist = defaultWatchlist,
  timeoutMs = 6500
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("当前 Node 运行时不支持 fetch，无法启用外部行情。");
  }

  return {
    mode: "eastmoney",
    watchlist,
    async getSnapshot(query) {
      const item = resolveStock(watchlist, query);
      if (!item) {
        throw createStockNotFound(query, watchlist);
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      const url = new URL("https://push2his.eastmoney.com/api/qt/stock/kline/get");
      url.searchParams.set("secid", eastmoneySecId(item));
      url.searchParams.set("fields1", "f1,f2,f3,f4,f5,f6");
      url.searchParams.set("fields2", "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61");
      url.searchParams.set("klt", "101");
      url.searchParams.set("fqt", "1");
      url.searchParams.set("beg", "20200101");
      url.searchParams.set("end", "20500101");

      try {
        const response = await fetchImpl(url, { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`外部行情请求失败：HTTP ${response.status}`);
        }

        const payload = await response.json();
        const data = payload?.data;
        const candles = assertFiniteCandles((data?.klines || []).map(parseEastmoneyKline));
        if (!candles.length) {
          throw new Error("外部行情返回为空。");
        }

        const latest = candles.at(-1);
        return {
          item: {
            ...item,
            name: data?.name || item.name,
            symbol: data?.code || item.symbol
          },
          candles,
          marketData: {
            source: "eastmoney",
            provider: "eastmoney",
            realtime: false,
            asOf: latest.time,
            notice: "当前使用东方财富公开日线行情，适合生成最新日线级技术分析；实盘前仍以 QMT 登录后的行情和委托回报为准。"
          }
        };
      } finally {
        clearTimeout(timeout);
      }
    }
  };
}

export function createMarketProvider({
  mode = process.env.MARKET_DATA_PROVIDER || "auto",
  liveProvider,
  fallbackProvider = createMockProvider()
} = {}) {
  const normalizedMode = normalize(mode).toLowerCase();
  if (normalizedMode === "mock") {
    return fallbackProvider;
  }

  const externalProvider = liveProvider || createEastmoneyProvider();
  if (normalizedMode === "eastmoney") {
    return {
      mode: "eastmoney",
      watchlist: externalProvider.watchlist,
      async getSnapshot(query) {
        return ensureEnoughCandles(await externalProvider.getSnapshot(query));
      }
    };
  }

  return {
    mode: "auto",
    watchlist: fallbackProvider.watchlist,
    async getSnapshot(query) {
      try {
        return ensureEnoughCandles(await externalProvider.getSnapshot(query));
      } catch (error) {
        const fallback = await fallbackProvider.getSnapshot(query);
        return {
          ...fallback,
          marketData: {
            ...fallback.marketData,
            fallbackFrom: "auto",
            notice: `外部行情暂不可用，已回退 mock 非实时数据：${error.message}`
          }
        };
      }
    }
  };
}
