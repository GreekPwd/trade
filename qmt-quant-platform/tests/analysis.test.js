import test from "node:test";
import assert from "node:assert/strict";
import { sampleCandles, watchlist } from "../src/data/sample-market.js";
import { buildTechnicalTradePlan } from "../src/analysis/trade-plan.js";

test("buildTechnicalTradePlan returns indicators levels and execution plan", () => {
  const symbol = watchlist[0];
  const result = buildTechnicalTradePlan({
    name: symbol.name,
    sector: symbol.sector,
    candles: sampleCandles[symbol.symbol]
  });

  assert.equal(result.name, symbol.name);
  assert.equal(result.latestClose > 0, true);
  assert.equal(Number.isFinite(result.trend.ema10), true);
  assert.equal(Number.isFinite(result.trend.rsi), true);
  assert.equal(Number.isFinite(result.risk.atr), true);
  assert.equal(result.levels.support.length, 2);
  assert.equal(result.levels.resistance.length, 2);
  assert.equal(result.risk.stopLoss < result.buyPlan.primaryEntry, true);
  assert.equal(result.targets.firstTarget > result.buyPlan.primaryEntry, true);
  assert.match(result.actionPlan.actionLabel, /低吸|突破|观察|等待|减仓/);
});
