import test from "node:test";
import assert from "node:assert/strict";
import { createAppHandler } from "../server.js";
import { createMockProvider } from "../src/data/market-provider.js";

test("health endpoint returns platform identity", async () => {
  const response = await createAppHandler()({ url: "/api/health" });

  assert.equal(response.status, 200);
  assert.equal(response.body.status, "ok");
  assert.equal(response.body.service, "qmt-quant-platform");
});

test("bootstrap returns qmt config account and strategy data", async () => {
  const response = await createAppHandler()({ url: "/api/bootstrap" });

  assert.equal(response.status, 200);
  assert.equal(response.body.qmt.installPath, "D:\\workspace\\JHJZSP\\JHJZSP");
  assert.equal(response.body.qmt.mode, "mock");
  assert.equal(response.body.account.mode, "mock");
  assert.equal(response.body.watchlist.length > 0, true);
  assert.equal(response.body.strategyPresets.length >= 3, true);
  assert.equal(response.body.marketData.source, "mock");
  assert.equal(response.body.marketData.realtime, false);
});

test("analyze endpoint accepts symbol code and stock name queries", async () => {
  const byCode = await createAppHandler()({ url: "/api/analyze?symbol=002463" });
  const byName = await createAppHandler()({ url: "/api/analyze?symbol=沪电股份" });

  assert.equal(byCode.status, 200);
  assert.equal(byCode.body.item.symbol, "002463");
  assert.equal(byName.status, 200);
  assert.equal(byName.body.item.symbol, "002463");
  assert.equal(byName.body.technicalPlan.name, "沪电股份");
  assert.equal(byName.body.marketData.source, "mock");
  assert.equal(byName.body.marketData.realtime, false);
  assert.match(byName.body.marketData.notice, /非实时/);
});

test("analyze endpoint returns a clear error when a stock is not found", async () => {
  const response = await createAppHandler()({ url: "/api/analyze?symbol=not-found" });

  assert.equal(response.status, 404);
  assert.equal(response.body.error.code, "STOCK_NOT_FOUND");
  assert.match(response.body.error.message, /not-found/);
});

test("analyze endpoint uses the configured market provider", async () => {
  const mock = await createMockProvider().getSnapshot("002463");
  const response = await createAppHandler({
    marketProvider: {
      watchlist: [mock.item],
      async getSnapshot() {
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
    }
  })({ url: "/api/analyze?symbol=002463" });

  assert.equal(response.status, 200);
  assert.equal(response.body.marketData.source, "eastmoney");
  assert.equal(response.body.marketData.asOf, "2026-05-22");
});
