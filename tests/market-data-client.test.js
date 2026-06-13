import test from "node:test";
import assert from "node:assert/strict";
import { fetchDailyStock, fetchTrendCandidates } from "../src/market-data.js";

test("market data client helpers request fresh data when forceRefresh is set", async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls = [];

  globalThis.fetch = async (url) => {
    requestedUrls.push(String(url));

    return {
      ok: true,
      async json() {
        return String(url).includes("trend-candidates")
          ? { items: [] }
          : { symbol: "002463", candles: [] };
      }
    };
  };

  try {
    await fetchDailyStock("002463", 220, { forceRefresh: true });
    await fetchTrendCandidates({ forceRefresh: true });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requestedUrls[0], "/api/stock/daily?symbol=002463&days=220&refresh=1");
  assert.equal(requestedUrls[1], "/api/stock/trend-candidates?refresh=1");
});
