import test from "node:test";
import assert from "node:assert/strict";
import {
  approveRiskOrder,
  evaluateStrategySignal,
  fetchDailyStock,
  fetchLiveState,
  fetchStrategies,
  fetchTrendCandidates,
  saveLiveControl
} from "../src/market-data.js";

test("market data client helpers request fresh data when forceRefresh is set", async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls = [];

  globalThis.fetch = async (url) => {
    requestedUrls.push(String(url));

    return {
      ok: true,
      async text() {
        return JSON.stringify(
          String(url).includes("trend-candidates")
            ? { items: [] }
            : { symbol: "002463", candles: [] }
        );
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

test("live console client helpers call strategy risk and control APIs", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];

  globalThis.fetch = async (url, options = {}) => {
    requests.push({
      url: String(url),
      method: options.method || "GET",
      body: options.body ? JSON.parse(options.body) : null
    });

    return {
      ok: true,
      async text() {
        let payload = {};

        if (url === "/api/live/state") {
          payload = { tradingStatus: "RUNNING", control: { dryRun: true } };
        } else if (url === "/api/live/control") {
          payload = { control: { pauseBuying: true } };
        } else if (url === "/api/strategies") {
          payload = { items: [{ name: "dragon_momentum" }], groups: [] };
        } else if (url === "/api/strategy/evaluate") {
          payload = { strategy: "dragon_momentum", side: "buy" };
        } else if (url === "/api/risk/approve") {
          payload = { decision: "approve" };
        }

        return JSON.stringify(payload);
      }
    };
  };

  try {
    assert.equal((await fetchLiveState()).tradingStatus, "RUNNING");
    assert.equal((await saveLiveControl({ pauseBuying: true })).control.pauseBuying, true);
    assert.equal((await fetchStrategies()).items[0].name, "dragon_momentum");
    assert.equal((await evaluateStrategySignal("dragon_momentum", { symbol: "300001" })).side, "buy");
    assert.equal((await approveRiskOrder({ symbol: "300001" }, { capital: 100000 })).decision, "approve");
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.deepEqual(requests.map((item) => [item.url, item.method]), [
    ["/api/live/state", "GET"],
    ["/api/live/control", "POST"],
    ["/api/strategies", "GET"],
    ["/api/strategy/evaluate", "POST"],
    ["/api/risk/approve", "POST"]
  ]);
  assert.deepEqual(requests[3].body, {
    strategy: "dragon_momentum",
    stock: { symbol: "300001" }
  });
  assert.deepEqual(requests[4].body, {
    order: { symbol: "300001" },
    context: { capital: 100000 }
  });
});

test("market-data browser helper stays free of Node-only service imports", async () => {
  const source = await import("node:fs/promises")
    .then((fs) => fs.readFile(new URL("../src/market-data.js", import.meta.url), "utf8"));

  assert.equal(source.includes("./market-data-service.js"), false);
  assert.equal(source.includes("node:"), false);
});
