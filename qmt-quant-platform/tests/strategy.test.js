import test from "node:test";
import assert from "node:assert/strict";
import { sampleCandles, watchlist } from "../src/data/sample-market.js";
import { buildTechnicalTradePlan } from "../src/analysis/trade-plan.js";
import { evaluateStrategy } from "../src/strategy/evaluate.js";
import { strategyPresets } from "../src/strategy/presets.js";

test("trend strategy produces a paper-trade decision with reasons", () => {
  const symbol = watchlist[0];
  const plan = buildTechnicalTradePlan({
    name: symbol.name,
    sector: symbol.sector,
    candles: sampleCandles[symbol.symbol]
  });

  const result = evaluateStrategy({
    preset: strategyPresets[0],
    technicalPlan: plan,
    executionMode: "mock",
    risk: { maxPositionPercent: 30 }
  });

  assert.match(result.action, /BUY|WATCH|BLOCK/);
  assert.equal(result.reasons.length > 0, true);
  assert.equal(result.executionMode, "mock");
});

test("live mode is blocked until explicitly implemented", () => {
  const result = evaluateStrategy({
    preset: strategyPresets[0],
    technicalPlan: {
      technicalScore: 95,
      trend: { state: "多头趋势", rsi: 62, histogram: 0.1, volumeRatio: 1.2 },
      risk: { isActionable: true, rewardMultiple: 2.2 },
      actionPlan: { actionLabel: "可突破跟随" }
    },
    executionMode: "live",
    risk: { maxPositionPercent: 30 }
  });

  assert.equal(result.action, "BLOCK");
  assert.equal(result.blocked, true);
  assert.equal(result.blockCode, "LIVE_TRADING_DISABLED");
});
