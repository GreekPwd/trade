import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildPortfolioAnalysisSummary,
  collectAnalysisPool,
  dedupeStockRecords
} from "../src/analysis-portfolio.js";

test("collectAnalysisPool merges watchlist screener qmt and candidates without duplicates", () => {
  const pool = collectAnalysisPool({
    researchStocks: [{ symbol: "600519", name: "贵州茅台", market: "消费", analysis: { technicalScore: 88, trend: { state: "多头" }, actionPlan: { actionLabel: "持有" } }, candles: [] }],
    marketScreenerStocks: [{ symbol: "600519", name: "贵州茅台", analysis: { technicalScore: 90, trend: { state: "多头" }, actionPlan: { actionLabel: "持有" } }, candles: [] }],
    qmtPositions: [{ symbol: "600519", name: "贵州茅台", volume: 100, avgPrice: 1500, floatProfitPercent: 2.1 }],
    candidateRecords: [{ symbol: "300001", name: "科技A", sector: "AI", price: 20, technicalPlan: { technicalScore: 75, trend: { state: "观察" }, actionPlan: { actionLabel: "等待" } }, candles: [] }],
    source: "combined"
  });

  assert.equal(pool.length, 2);
  assert.equal(pool[0].symbol, "600519");
});

test("buildPortfolioAnalysisSummary groups scores and urgent holdings", () => {
  const summary = buildPortfolioAnalysisSummary([
    { symbol: "600519", name: "贵州茅台", source: "qmt", score: 82, trendState: "多头", actionLabel: "持有", analysis: { technicalScore: 82 }, position: { floatProfitPercent: 3 } },
    { symbol: "300001", name: "科技A", source: "screener", score: 58, trendState: "观望", actionLabel: "等待修复", analysis: { technicalScore: 58 } }
  ]);

  assert.equal(summary.total, 2);
  assert.equal(summary.buckets.strong.length, 1);
  assert.equal(summary.urgent.length, 1);
  assert.match(summary.headline, /共 2 只/);
});

test("dedupeStockRecords keeps latest merged source", () => {
  const list = dedupeStockRecords([
    { symbol: "600519", name: "贵州茅台", source: "watchlist" },
    { symbol: "600519", name: "贵州茅台", source: "qmt" }
  ]);

  assert.equal(list.length, 1);
  assert.match(list[0].source, /watchlist/);
});
