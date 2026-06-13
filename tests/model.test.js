import test from "node:test";
import assert from "node:assert/strict";
import {
  blendCandidateScore,
  buildPositionPlan,
  classifyMarketRegime,
  rankCandidateSelections,
  rankCandidates,
} from "../src/model.js";
import { buildTechnicalTradePlan } from "../src/analysis.js";

test("classifyMarketRegime returns attack when score is high", () => {
  const result = classifyMarketRegime({
    trend: 90,
    turnover: 85,
    northbound: 80,
    limitBreakout: 75,
    breadth: 88,
    policy: 78,
  });

  assert.equal(result.mode, "进攻");
  assert.equal(result.bias, "主线趋势");
});

test("rankCandidates sorts candidates by weighted score", () => {
  const result = rankCandidates(
    [
      {
        name: "沪电股份",
        theme: 92,
        volumePrice: 89,
        earnings: 78,
        chips: 86,
        catalyst: 81,
        price: 32.6
      },
      {
        name: "中际旭创",
        theme: 90,
        volumePrice: 84,
        earnings: 88,
        chips: 82,
        catalyst: 79,
        price: 141.2
      }
    ],
    {
      theme: 0.3,
      volumePrice: 0.25,
      earnings: 0.15,
      chips: 0.15,
      catalyst: 0.15
    }
  );

  assert.equal(result[0].name, "沪电股份");
  assert.ok(result[0].score > result[1].score);
});

test("buildPositionPlan sizes a position from capital and risk rules", () => {
  const result = buildPositionPlan({
    capital: 500000,
    riskPercent: 1,
    stopLossPercent: 6,
    entryPrice: 32.6,
    conviction: 0.9,
  });

  assert.equal(result.maxLoss, 5000);
  assert.ok(result.positionValue > 0);
  assert.ok(result.positionShares > 0);
});

test("buildPositionPlan returns a protection state when capital is invalid", () => {
  const result = buildPositionPlan({
    capital: 0,
    riskPercent: 1,
    stopLossPercent: 6,
    entryPrice: 32.6,
    conviction: 0.9,
  });

  assert.equal(result.positionValue, 0);
  assert.equal(result.positionShares, 0);
  assert.equal(result.expectedLoss, 0);
  assert.equal(result.isProtected, true);
  assert.match(result.protectionMessage, /账户资金|风险参数/);
});

test("buildPositionPlan returns a protection state when stop loss is too wide for the setup", () => {
  const result = buildPositionPlan({
    capital: 500000,
    riskPercent: 0.4,
    stopLossPercent: 15,
    entryPrice: 141.2,
    conviction: 0.45,
  });

  assert.equal(result.isProtected, true);
  assert.equal(result.positionValue, 0);
  assert.equal(result.positionShares, 0);
  assert.match(result.protectionMessage, /空仓|不交易|等待/);
});

test("buildPositionPlan recommends standing aside when the market is defensive and setup quality is weak", () => {
  const result = buildPositionPlan({
    capital: 500000,
    riskPercent: 1,
    stopLossPercent: 5.8,
    entryPrice: 91.5,
    conviction: 0.58,
    marketMode: "防守",
    setupScore: 84.6,
  });

  assert.equal(result.isProtected, true);
  assert.equal(result.protectionReason, "setup");
  assert.equal(result.positionValue, 0);
  assert.equal(result.positionShares, 0);
  assert.match(result.protectionMessage, /空仓也是策略|空仓等待|等待/);
});

test("buildTechnicalTradePlan explains why a stock is selected and returns buy/sell/risk levels", () => {
  const candles = Array.from({ length: 40 }, (_, index) => {
    const base = 24 + index * 0.42;
    return {
      time: `2026-03-${String(index + 1).padStart(2, "0")}`,
      open: Number((base - 0.18).toFixed(2)),
      high: Number((base + 0.55).toFixed(2)),
      low: Number((base - 0.48).toFixed(2)),
      close: Number(base.toFixed(2)),
      volume: 1000000 + index * 18000
    };
  });

  const result = buildTechnicalTradePlan({
    name: "沪电股份",
    sector: "算力主线",
    candles
  });

  assert.equal(result.name, "沪电股份");
  assert.equal(result.trend.state, "多头趋势");
  assert.equal(result.technicalScore >= 80, true);
  assert.match(result.technicalLabel, /setup|观察/);
  assert.equal(result.reasons.length >= 3, true);
  assert.equal(result.buyPlan.primaryEntry > 0, true);
  assert.equal(result.risk.stopLoss < result.buyPlan.primaryEntry, true);
  assert.equal(result.targets.firstTarget > result.buyPlan.primaryEntry, true);
  assert.equal(result.levels.support.length >= 2, true);
  assert.equal(result.levels.resistance.length >= 2, true);
  assert.match(result.actionPlan.actionLabel, /低吸|突破|观察|等待|减仓/);
  assert.equal(result.actionPlan.nextSteps.length >= 2, true);
  assert.match(result.executionSummary, /买点|止损|止盈/);
});

test("buildTechnicalTradePlan tells users to wait when trend quality is weak", () => {
  const candles = Array.from({ length: 40 }, (_, index) => {
    const base = 36 - index * 0.25 + (index % 3 === 0 ? 0.12 : -0.08);
    return {
      time: `2026-04-${String(index + 1).padStart(2, "0")}`,
      open: Number((base + 0.15).toFixed(2)),
      high: Number((base + 0.38).toFixed(2)),
      low: Number((base - 0.44).toFixed(2)),
      close: Number(base.toFixed(2)),
      volume: 900000 - index * 7000
    };
  });

  const result = buildTechnicalTradePlan({
    name: "赛力斯",
    sector: "智能汽车",
    candles
  });

  assert.equal(result.trend.state, "观望");
  assert.equal(result.risk.isActionable, false);
  assert.equal(result.technicalScore < 60, true);
  assert.match(result.actionPlan.actionLabel, /等待修复|区间观察|减仓\/离场/);
  assert.equal(result.levels.invalidation > 0, true);
  assert.match(result.executionSummary, /等待|观望|空仓/);
});

test("rankCandidateSelections favors stronger technical setups more in defensive markets", () => {
  const attackBlend = blendCandidateScore(90, 70, "进攻");
  const defenseBlend = blendCandidateScore(90, 70, "防守");

  assert.ok(defenseBlend < attackBlend);

  const result = rankCandidateSelections(
    [
      { name: "候选A", score: 90, technicalScore: 68 },
      { name: "候选B", score: 86, technicalScore: 94 }
    ],
    "防守"
  );

  assert.equal(result[0].name, "候选B");
  assert.ok(result[0].combinedScore > result[1].combinedScore);
});

test("buildTechnicalTradePlan derives support and resistance around recent swing structure", () => {
  const candles = Array.from({ length: 40 }, (_, index) => {
    const base = 18 + index * 0.2 + (index % 5 === 0 ? 0.35 : -0.12);

    return {
      time: `2026-02-${String(index + 1).padStart(2, "0")}`,
      open: Number((base - 0.08).toFixed(2)),
      high: Number((base + 0.42 + (index % 7 === 0 ? 0.25 : 0)).toFixed(2)),
      low: Number((base - 0.38 - (index % 6 === 0 ? 0.16 : 0)).toFixed(2)),
      close: Number(base.toFixed(2)),
      volume: 620000 + index * 9000
    };
  });

  const result = buildTechnicalTradePlan({
    name: "测试个股",
    sector: "A股个股",
    candles
  });

  assert.equal(result.levels.support[0].price <= result.latestClose, true);
  assert.equal(result.levels.resistance[0].price >= result.latestClose, true);
  assert.equal(result.levels.support[0].label.length > 0, true);
  assert.equal(result.levels.resistance[0].label.length > 0, true);
});

test("buildTechnicalTradePlan keeps pullback entries and support below price when trend is weak", () => {
  const candles = Array.from({ length: 40 }, (_, index) => {
    const base = index < 34 ? 30 + index * 0.08 : 32.6 - (index - 33) * 0.55;

    return {
      time: `2026-05-${String(index + 1).padStart(2, "0")}`,
      open: Number((base + 0.12).toFixed(2)),
      high: Number((base + 0.32).toFixed(2)),
      low: Number((base - 0.35).toFixed(2)),
      close: Number(base.toFixed(2)),
      volume: 700000 + index * 3000
    };
  });

  const result = buildTechnicalTradePlan({
    name: "弱势回落股",
    sector: "测试板块",
    candles
  });

  assert.equal(result.risk.isActionable, false);
  assert.equal(result.buyPlan.primaryEntry <= result.latestClose, true);
  assert.equal(result.levels.support[0].price <= result.latestClose, true);
  assert.equal(result.levels.support[0].price >= result.levels.support[1].price, true);
  assert.equal(result.risk.stopLoss < result.buyPlan.primaryEntry, true);
});

test("buildTechnicalTradePlan returns finite scores when recent volume is zero", () => {
  const candles = Array.from({ length: 40 }, (_, index) => {
    const base = 20 + index * 0.18;

    return {
      time: `2026-06-${String(index + 1).padStart(2, "0")}`,
      open: Number((base - 0.08).toFixed(2)),
      high: Number((base + 0.28).toFixed(2)),
      low: Number((base - 0.25).toFixed(2)),
      close: Number(base.toFixed(2)),
      volume: 0
    };
  });

  const result = buildTechnicalTradePlan({
    name: "停牌样本",
    sector: "测试板块",
    candles
  });

  assert.equal(Number.isFinite(result.trend.volumeRatio), true);
  assert.equal(result.trend.volumeRatio, 0);
  assert.equal(Number.isFinite(result.technicalScore), true);
  assert.equal(result.technicalScore < 90, true);
});
