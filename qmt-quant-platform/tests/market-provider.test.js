import test from "node:test";
import assert from "node:assert/strict";
import {
  createEastmoneyProvider,
  createMarketProvider,
  createMockProvider,
  resolveStock
} from "../src/data/market-provider.js";
import { watchlist } from "../src/data/sample-market.js";

test("resolveStock accepts code exchange suffix and Chinese name", () => {
  assert.equal(resolveStock(watchlist, "002463").symbol, "002463");
  assert.equal(resolveStock(watchlist, "002463.SZ").symbol, "002463");
  assert.equal(resolveStock(watchlist, "SZ002463").symbol, "002463");
  assert.equal(resolveStock(watchlist, "沪电股份").symbol, "002463");
});

test("mock provider returns deterministic candles and explicit non-realtime metadata", async () => {
  const provider = createMockProvider();
  const snapshot = await provider.getSnapshot("002463");

  assert.equal(snapshot.item.symbol, "002463");
  assert.equal(snapshot.marketData.source, "mock");
  assert.equal(snapshot.marketData.realtime, false);
  assert.equal(snapshot.candles.length >= 35, true);
});

test("auto market provider uses live provider when it returns enough candles", async () => {
  const provider = createMarketProvider({
    mode: "auto",
    liveProvider: {
      async getSnapshot() {
        const mock = await createMockProvider().getSnapshot("002463");
        return {
          ...mock,
          marketData: {
            source: "eastmoney",
            provider: "eastmoney",
            realtime: false,
            asOf: "2026-05-22",
            notice: "外部日线行情"
          }
        };
      }
    },
    fallbackProvider: createMockProvider()
  });

  const snapshot = await provider.getSnapshot("002463");

  assert.equal(snapshot.marketData.source, "eastmoney");
  assert.equal(snapshot.marketData.asOf, "2026-05-22");
});

test("auto market provider falls back to mock with a clear notice when live provider fails", async () => {
  const provider = createMarketProvider({
    mode: "auto",
    liveProvider: {
      async getSnapshot() {
        throw new Error("network unavailable");
      }
    },
    fallbackProvider: createMockProvider()
  });

  const snapshot = await provider.getSnapshot("002463");

  assert.equal(snapshot.marketData.source, "mock");
  assert.equal(snapshot.marketData.fallbackFrom, "auto");
  assert.match(snapshot.marketData.notice, /network unavailable/);
});

test("eastmoney provider parses kline payload into candles", async () => {
  const provider = createEastmoneyProvider({
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return {
          data: {
            name: "沪电股份",
            code: "002463",
            klines: [
              "2026-05-21,108.10,109.20,110.00,107.80,200000,0",
              "2026-05-22,109.20,110.50,111.30,108.90,250000,0"
            ]
          }
        };
      }
    })
  });

  const snapshot = await provider.getSnapshot("002463");

  assert.equal(snapshot.item.name, "沪电股份");
  assert.equal(snapshot.marketData.source, "eastmoney");
  assert.equal(snapshot.marketData.asOf, "2026-05-22");
  assert.deepEqual(snapshot.candles.at(-1), {
    time: "2026-05-22",
    open: 109.2,
    close: 110.5,
    high: 111.3,
    low: 108.9,
    volume: 250000
  });
});
