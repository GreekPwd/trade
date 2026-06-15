import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  appendLiveEvent,
  appendLiveOrder,
  createDefaultLiveState,
  createLiveStateStore,
  updateLiveControl
} from "../src/live-state.js";
import {
  evaluateStrategy,
  getStrategyGroups,
  listStrategies
} from "../src/strategy-registry.js";
import { approveRiskOrder } from "../src/risk-engine.js";
import { createAppHandler } from "../src/market-data-service.js";

function buildCandles({ length = 80, start = 20, drift = 0.1, curve = 0, volumeStart = 1000000, volumeDrift = 10000 }) {
  return Array.from({ length }, (_, index) => {
    const close = start + drift * index + curve * index * index;
    return {
      time: `2026-01-${String((index % 28) + 1).padStart(2, "0")}`,
      open: Number((close - 0.1).toFixed(2)),
      high: Number((close + 0.5).toFixed(2)),
      low: Number((close - 0.5).toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: Math.max(1, Math.round(volumeStart + volumeDrift * index))
    };
  });
}

test("live state store creates defaults and keeps rolling events and orders", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "trade-live-"));

  try {
    const store = createLiveStateStore(path.join(dir, "live_state.json"));
    const initial = await store.load();

    assert.equal(initial.tradingStatus, "RUNNING");
    assert.equal(initial.control.dryRun, true);

    await store.save(appendLiveEvent(initial, { level: "INFO", title: "signal", message: "buy watch" }, 2));
    const withEvent = await store.load();
    await store.save(appendLiveOrder(withEvent, { symbol: "300001", side: "buy", status: "dry_run" }, 2));
    const finalState = await store.load();

    assert.equal(finalState.events.length, 1);
    assert.equal(finalState.orders.length, 1);
    assert.ok(finalState.updatedAt);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("updateLiveControl only accepts known CEO control fields", () => {
  const state = createDefaultLiveState();
  const updated = updateLiveControl(state, {
    pauseBuying: true,
    maxDailyLoss: -0.015,
    unknown: "ignored"
  });

  assert.equal(updated.control.pauseBuying, true);
  assert.equal(updated.control.maxDailyLoss, -0.015);
  assert.equal(Object.hasOwn(updated.control, "unknown"), false);
});

test("strategy registry exposes grouped strategies and evaluates deterministic signals", () => {
  const groups = getStrategyGroups();
  const strategies = listStrategies();

  assert.ok(groups.some((group) => group.name === "technical"));
  assert.ok(strategies.some((item) => item.name === "turtle_donchian"));
  assert.ok(strategies.some((item) => item.name === "dragon_momentum"));

  const turtle = evaluateStrategy("turtle_donchian", {
    symbol: "300001",
    name: "强势科技",
    sector: "AI算力",
    candles: buildCandles({ start: 18, drift: 0.18, curve: 0.001, volumeDrift: 20000 })
  });
  const grid = evaluateStrategy("grid_classic", {
    symbol: "600001",
    name: "区间银行",
    sector: "银行",
    candles: buildCandles({ start: 10, drift: 0, curve: 0, volumeDrift: 0 })
  });

  assert.equal(turtle.strategy, "turtle_donchian");
  assert.match(turtle.side, /buy|hold|sell/);
  assert.ok(turtle.reason);
  assert.equal(grid.strategy, "grid_classic");
  assert.ok(grid.metadata.group);
});

test("risk engine rejects halted systems and caps oversized orders", () => {
  const halted = approveRiskOrder({
    state: { ...createDefaultLiveState(), tradingStatus: "HALTED" },
    order: { symbol: "300001", side: "buy", amount: 20000, price: 50, quantity: 400 },
    context: { capital: 1000000 }
  });
  const oversized = approveRiskOrder({
    state: createDefaultLiveState(),
    order: { symbol: "300001", side: "buy", amount: 400000, price: 50, quantity: 8000 },
    context: { capital: 1000000, maxSingleOrderPercent: 0.2 }
  });
  const approved = approveRiskOrder({
    state: createDefaultLiveState(),
    order: { symbol: "300001", side: "buy", amount: 80000, price: 50, quantity: 1600 },
    context: { capital: 1000000, atr: 2, entryPrice: 50, stopLossPrice: 46 }
  });

  assert.equal(halted.decision, "halt");
  assert.equal(oversized.decision, "reject");
  assert.equal(approved.decision, "approve");
  assert.equal(approved.rules.every((rule) => rule.passed), true);
});

test("risk engine applies repo-style Kris policy gates for blacklist exposure and force-clear", () => {
  const baseState = {
    ...createDefaultLiveState(),
    positions: [
      { symbol: "300001", name: "AI One", sector: "AI算力", marketValue: 180000 },
      { symbol: "300002", name: "AI Two", sector: "AI算力", marketValue: 170000 },
      { symbol: "600001", name: "Bank", sector: "银行", marketValue: 120000 }
    ],
    control: {
      ...createDefaultLiveState().control,
      riskPolicy: {
        maxPositions: 3,
        maxPositionPercent: 0.2,
        maxSectorPercent: 0.4,
        symbolBlacklist: ["688001"],
        eventKeywords: ["监管问询"],
        blockSt: true
      }
    }
  };

  const blockedBySt = approveRiskOrder({
    state: baseState,
    order: { symbol: "000001", side: "buy", amount: 30000, price: 10, quantity: 3000 },
    context: { capital: 1000000, stock: { name: "*ST 测试", sector: "消费" } }
  });
  const blockedByBlacklist = approveRiskOrder({
    state: baseState,
    order: { symbol: "688001", side: "buy", amount: 30000, price: 30, quantity: 1000 },
    context: { capital: 1000000, stock: { name: "黑名单标的", sector: "半导体" } }
  });
  const blockedByCount = approveRiskOrder({
    state: baseState,
    order: { symbol: "300003", side: "buy", amount: 30000, price: 15, quantity: 2000 },
    context: { capital: 1000000, stock: { name: "新开仓", sector: "新能源" } }
  });
  const blockedBySingleExposure = approveRiskOrder({
    state: baseState,
    order: { symbol: "300001", side: "buy", amount: 50000, price: 25, quantity: 2000 },
    context: { capital: 1000000, stock: { name: "AI One", sector: "AI算力" } }
  });
  const blockedByEvent = approveRiskOrder({
    state: baseState,
    order: { symbol: "600002", side: "buy", amount: 30000, price: 10, quantity: 3000 },
    context: {
      capital: 1000000,
      stock: { name: "事件风险", sector: "银行" },
      eventText: "公司收到监管问询函"
    }
  });
  const forceClear = approveRiskOrder({
    state: {
      ...baseState,
      control: {
        ...baseState.control,
        forceClearAll: true
      }
    },
    order: { symbol: "300001", side: "buy", amount: 30000, price: 10, quantity: 3000 },
    context: { capital: 1000000, stock: { name: "AI One", sector: "AI算力" } }
  });

  assert.equal(blockedBySt.decision, "reject");
  assert.equal(blockedBySt.failedRules.some((rule) => rule.name === "st_blacklist"), true);
  assert.equal(blockedByBlacklist.failedRules.some((rule) => rule.name === "symbol_blacklist"), true);
  assert.equal(blockedByCount.failedRules.some((rule) => rule.name === "max_positions"), true);
  assert.equal(blockedBySingleExposure.failedRules.some((rule) => rule.name === "single_position_exposure"), true);
  assert.equal(blockedByEvent.failedRules.some((rule) => rule.name === "event_risk"), true);
  assert.equal(forceClear.decision, "halt");
  assert.equal(forceClear.failedRules.some((rule) => rule.name === "force_clear_all"), true);
});

test("app handler exposes live state strategy and risk APIs", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "trade-live-api-"));

  try {
    const liveStateStore = createLiveStateStore(path.join(dir, "live_state.json"));
    const handler = createAppHandler({
      marketDataService: {
        async getDailyStockData() {
          throw new Error("should not be called");
        },
        async searchStocks() {
          throw new Error("should not be called");
        }
      },
      liveStateStore,
      readStaticFile: async () => {
        throw new Error("should not be called");
      }
    });

    const stateResponse = await handler({ url: "/api/live/state" });
    const controlResponse = await handler({
      url: "/api/live/control",
      method: "POST",
      body: JSON.stringify({ pauseBuying: true })
    });
    const strategiesResponse = await handler({ url: "/api/strategies" });
    const evaluateResponse = await handler({
      url: "/api/strategy/evaluate",
      method: "POST",
      body: JSON.stringify({
        strategy: "dragon_momentum",
        stock: {
          symbol: "300001",
          name: "强势科技",
          sector: "AI算力",
          candles: buildCandles({ start: 18, drift: 0.18, curve: 0.001, volumeDrift: 22000 })
        }
      })
    });
    const riskResponse = await handler({
      url: "/api/risk/approve",
      method: "POST",
      body: JSON.stringify({
        order: { symbol: "300001", side: "buy", amount: 80000, price: 50, quantity: 1600 },
        context: { capital: 1000000 }
      })
    });

    assert.equal(stateResponse.status, 200);
    assert.equal(controlResponse.body.control.pauseBuying, true);
    assert.equal(strategiesResponse.body.items.some((item) => item.name === "dragon_momentum"), true);
    assert.equal(evaluateResponse.body.strategy, "dragon_momentum");
    assert.equal(riskResponse.body.decision, "reject");
    assert.equal(riskResponse.body.failedRules.some((rule) => rule.name === "pause_buying"), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
