import test from "node:test";
import assert from "node:assert/strict";
import {
  buildQuantStrategyDashboard,
  calculateFactorScores,
  classifyRotationPhase,
  rankSectorsByStrength,
  sizeRiskBudget
} from "../src/quant-strategy.js";

function buildCandles({ length = 130, start = 20, drift = 0.1, curve = 0, volumeStart = 1000000, volumeDrift = 10000 }) {
  return Array.from({ length }, (_, index) => {
    const close = start + drift * index + curve * index * index;
    return {
      time: `2026-01-${String((index % 28) + 1).padStart(2, "0")}`,
      open: Number((close - 0.1).toFixed(2)),
      high: Number((close + 0.4).toFixed(2)),
      low: Number((close - 0.4).toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: Math.max(1, Math.round(volumeStart + volumeDrift * index))
    };
  });
}

test("rankSectorsByStrength ranks sectors using momentum relative strength and volume expansion", () => {
  const sectors = [
    {
      name: "AI算力",
      candles: buildCandles({ start: 18, drift: 0.12, curve: 0.002, volumeDrift: 40000 }),
      memberCount: 42
    },
    {
      name: "白酒消费",
      candles: buildCandles({ start: 38, drift: 0.02, curve: 0, volumeDrift: 2000 }),
      memberCount: 28
    },
    {
      name: "地产链",
      candles: buildCandles({ start: 16, drift: -0.03, curve: -0.0004, volumeDrift: -1000 }),
      memberCount: 35
    }
  ];

  const result = rankSectorsByStrength(sectors);

  assert.equal(result[0].name, "AI算力");
  assert.equal(result[0].rank, 1);
  assert.equal(result[0].mom21 > result[1].mom21, true);
  assert.equal(result[0].relativeStrength60 > 0, true);
  assert.equal(result[0].volumeRatio > 1, true);
  assert.equal(result.at(-1).name, "地产链");
});

test("classifyRotationPhase detects the velocity and acceleration quadrant", () => {
  const accelUp = classifyRotationPhase(
    buildCandles({ start: 20, drift: 0.05, curve: 0.004 }).map((item) => item.close)
  );
  const accelDown = classifyRotationPhase(
    buildCandles({ start: 40, drift: -0.02, curve: -0.003 }).map((item) => item.close)
  );

  assert.equal(accelUp.phase, "accel_up");
  assert.match(accelUp.action, /追踪|持有/);
  assert.equal(accelDown.phase, "accel_down");
  assert.match(accelDown.action, /清仓|不接/);
});

test("calculateFactorScores combines course factors into normalized alpha rankings", () => {
  const result = calculateFactorScores([
    {
      symbol: "300001",
      name: "强势科技",
      sector: "AI算力",
      amount: 800000000,
      candles: buildCandles({ start: 18, drift: 0.16, curve: 0.0015, volumeDrift: 22000 })
    },
    {
      symbol: "600001",
      name: "低波价值",
      sector: "银行",
      amount: 250000000,
      candles: buildCandles({ start: 12, drift: 0.03, curve: 0, volumeDrift: 3000 })
    },
    {
      symbol: "000001",
      name: "弱势回落",
      sector: "地产链",
      amount: 500000000,
      candles: buildCandles({ start: 28, drift: -0.04, curve: -0.001, volumeDrift: -1200 })
    }
  ]);

  assert.equal(result[0].symbol, "300001");
  assert.equal(result[0].rank, 1);
  assert.equal(Number.isFinite(result[0].alphaScore), true);
  assert.equal(result[0].factors.mom3m > result[2].factors.mom3m, true);
  assert.equal(result[2].symbol, "000001");
});

test("sizeRiskBudget applies total portfolio single position and sector risk caps", () => {
  const result = sizeRiskBudget({
    capital: 1000000,
    marketMode: "防御",
    positions: [
      { symbol: "300001", sector: "AI算力", entryPrice: 50, stopLossPrice: 47, conviction: 0.9, alphaScore: 1.6 },
      { symbol: "688001", sector: "AI算力", entryPrice: 80, stopLossPrice: 72, conviction: 0.8, alphaScore: 1.2 },
      { symbol: "600001", sector: "银行", entryPrice: 10, stopLossPrice: 9.5, conviction: 0.6, alphaScore: 0.2 }
    ]
  });

  assert.equal(result.totalRiskBudget, 6000);
  assert.equal(result.items.every((item) => item.shares % 100 === 0), true);
  assert.equal(result.items.every((item) => item.expectedLoss <= result.singleRiskCap), true);
  assert.equal(result.sectorUsage["AI算力"] <= result.sectorRiskCap, true);
  assert.equal(result.items[0].action, "allow");
  assert.equal(result.items[2].action, "skip");
});

test("buildQuantStrategyDashboard produces a morning-brief style strategy summary", () => {
  const dashboard = buildQuantStrategyDashboard({
    sectors: [
      { name: "AI算力", memberCount: 42, candles: buildCandles({ start: 18, drift: 0.14, curve: 0.0018, volumeDrift: 30000 }) },
      { name: "银行", memberCount: 36, candles: buildCandles({ start: 10, drift: 0.03, curve: 0, volumeDrift: 2000 }) }
    ],
    candidates: [
      { symbol: "300001", name: "强势科技", sector: "AI算力", candles: buildCandles({ start: 18, drift: 0.16, curve: 0.0015, volumeDrift: 22000 }) },
      { symbol: "600001", name: "低波价值", sector: "银行", candles: buildCandles({ start: 12, drift: 0.03, curve: 0, volumeDrift: 3000 }) }
    ],
    capital: 500000,
    marketMode: "均衡"
  });

  assert.equal(dashboard.topSectors[0].name, "AI算力");
  assert.equal(dashboard.picks[0].symbol, "300001");
  assert.match(dashboard.summary, /板块|多因子|风险预算/);
  assert.equal(dashboard.riskPlan.items.length > 0, true);
});
