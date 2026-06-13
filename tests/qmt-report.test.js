import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPositionReview,
  buildQmtReviewReport
} from "../src/qmt-report.js";

test("buildPositionReview renders concise holding diagnosis line", () => {
  const result = buildPositionReview({
    symbol: "600519",
    name: "贵州茅台",
    floatProfit: 14500,
    profitPercent: 1.8,
    advice: {
      adviceLabel: "减仓保护",
      note: "浮盈持仓但技术面转弱，优先锁定部分利润。"
    },
    analysis: {
      actionPlan: {
        actionLabel: "等待修复"
      }
    }
  });

  assert.match(result, /贵州茅台/);
  assert.match(result, /减仓保护/);
  assert.match(result, /等待修复/);
});

test("buildQmtReviewReport groups positions by priority band", () => {
  const result = buildQmtReviewReport([
    {
      symbol: "600519",
      name: "贵州茅台",
      floatProfit: 14500,
      advice: { adviceLabel: "减仓保护", priorityScore: 88, note: "note-a" },
      analysis: { actionPlan: { actionLabel: "等待修复" } }
    },
    {
      symbol: "300750",
      name: "宁德时代",
      floatProfit: -2200,
      advice: { adviceLabel: "高抛低吸观察", priorityScore: 62, note: "note-b" },
      analysis: { actionPlan: { actionLabel: "区间观察" } }
    },
    {
      symbol: "002594",
      name: "比亚迪",
      floatProfit: 8600,
      advice: { adviceLabel: "持有观察加仓", priorityScore: 24, note: "note-c" },
      analysis: { actionPlan: { actionLabel: "可突破跟随" } }
    }
  ]);

  assert.match(result.summary, /优先处理 1 只/);
  assert.equal(result.sections[0].items.length, 1);
  assert.equal(result.sections[1].items.length, 1);
  assert.equal(result.sections[2].items.length, 1);
  assert.match(result.text, /QMT 持仓体检报告/);
});
