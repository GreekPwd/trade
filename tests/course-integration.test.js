import test from "node:test";
import assert from "node:assert/strict";
import { brinsonAttribution, brinsonDemoPayload } from "../src/brinson.js";
import {
  loadTradeRecordsFromCsv,
  loadTradeRecordsFromLiveState,
  summarizeTradeRecords
} from "../src/trade-record.js";
import { walkForwardAnalysis } from "../src/walk-forward.js";
import {
  evaluateLifecycle,
  registerStrategy,
  seedDefaultLifecycleRegistry
} from "../src/strategy-lifecycle.js";
import { evaluateStrategy, listStrategies } from "../src/strategy-registry.js";
import { recordLiveEvaluation } from "../src/live-state.js";

test("listStrategies includes course registry strategies", () => {
  const names = listStrategies().map((item) => item.name);
  assert.ok(names.includes("macd_1d"));
  assert.ok(names.includes("multi_factor_top"));
  assert.ok(names.includes("ml_prob"));
  assert.equal(names.length >= 10, true);
});

test("evaluateStrategy supports macd_1d and multi_factor_top", () => {
  const candles = Array.from({ length: 80 }, (_, index) => {
    const close = 20 + index * 0.08 + Math.sin(index / 6) * 0.4;
    return {
      time: `2026-01-${String((index % 28) + 1).padStart(2, "0")}`,
      open: close - 0.1,
      high: close + 0.3,
      low: close - 0.3,
      close,
      volume: 1000000 + index * 1000
    };
  });

  const macd = evaluateStrategy("macd_1d", { symbol: "300001", name: "测试", candles });
  const factor = evaluateStrategy("multi_factor_top", { symbol: "300001", name: "测试", candles });

  assert.ok(["buy", "sell", "hold"].includes(macd.side));
  assert.ok(["buy", "sell", "hold"].includes(factor.side));
});

test("brinsonAttribution decomposes excess return", () => {
  const result = brinsonAttribution(brinsonDemoPayload());
  assert.ok(Math.abs(
    result.excessReturn - (result.allocationEffect + result.selectionEffect + result.interactionEffect)
  ) < 0.0001);
  assert.ok(result.byIndustry.length > 0);
});

test("trade record loader normalizes live state and csv", () => {
  const liveRecords = loadTradeRecordsFromLiveState({
    orders: [{
      symbol: "600519",
      name: "贵州茅台",
      side: "buy",
      quantity: 100,
      price: 1500,
      amount: 150000,
      status: "dry_run",
      timestamp: "2026-06-12T10:30:00.000Z"
    }]
  });
  assert.equal(liveRecords[0].code, "600519.SH");

  const csvRecords = loadTradeRecordsFromCsv(
    "证券代码,证券名称,成交日期,成交时间,买卖方向,成交数量,成交价格,成交金额\n600519,贵州茅台,20260612,10:30:00,买入,100,1500,150000"
  );
  assert.equal(csvRecords[0].side, "buy");
  assert.equal(summarizeTradeRecords(csvRecords).count, 1);
});

test("walkForwardAnalysis returns overfit verdict", () => {
  const candles = Array.from({ length: 120 }, (_, index) => {
    const close = 10 + index * 0.05 + Math.sin(index / 8) * 0.2;
    return { close, high: close + 0.2, low: close - 0.2, open: close - 0.05, volume: 1000 + index };
  });
  const report = walkForwardAnalysis({ candles, trainWindow: 60, testWindow: 20 });
  assert.ok(report.windows.length >= 2);
  assert.ok(report.verdict);
});

test("strategy lifecycle can register and evaluate migrations", () => {
  let registry = seedDefaultLifecycleRegistry();
  registry = registerStrategy(registry, "demo_strategy", "demo", "incubating");
  registry = {
    ...registry,
    strategies: {
      ...registry.strategies,
      demo_strategy: {
        ...registry.strategies.demo_strategy,
        kpi: {
          ...registry.strategies.demo_strategy.kpi,
          walkForwardIsOosRatio: 0.75
        }
      }
    }
  };
  const evaluated = evaluateLifecycle(registry);
  assert.ok(evaluated.migrations.some((item) => item.name === "demo_strategy"));
});

test("recordLiveEvaluation persists approved dry-run order", () => {
  const next = recordLiveEvaluation({
    control: { dryRun: true },
    events: [],
    orders: [],
    signals: []
  }, {
    signal: { strategy: "macd_1d", side: "buy", reason: "test", score: 0.7, symbol: "600519" },
    risk: { decision: "approve" },
    order: { symbol: "600519", side: "buy", quantity: 100, price: 1500, amount: 150000, strategy: "macd_1d" },
    event: { level: "INFO", title: "signal", message: "buy" }
  });

  assert.equal(next.orders.length, 1);
  assert.equal(next.orders[0].status, "dry_run");
  assert.equal(next.signals.length, 1);
  assert.equal(next.events.length, 1);
});
