import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAlertMessagePayload,
  detectImportantPositionAlerts
} from "../src/qmt-alerts.js";

test("detectImportantPositionAlerts finds advice downgrade and new weak positions", () => {
  const previous = [
    {
      symbol: "600519",
      name: "贵州茅台",
      profitPercent: 8.2,
      advice: { adviceLabel: "持有观察加仓", priorityScore: 24 },
      analysis: { actionPlan: { actionLabel: "可突破跟随" } }
    }
  ];
  const current = [
    {
      symbol: "600519",
      name: "贵州茅台",
      profitPercent: 2.1,
      advice: { adviceLabel: "减仓保护", priorityScore: 88, note: "浮盈持仓但技术面转弱" },
      analysis: { actionPlan: { actionLabel: "等待修复" } }
    },
    {
      symbol: "300750",
      name: "宁德时代",
      profitPercent: -6.4,
      advice: { adviceLabel: "优先减仓", priorityScore: 90, note: "持仓已弱于当前结构" },
      analysis: { actionPlan: { actionLabel: "等待修复" } }
    }
  ];

  const alerts = detectImportantPositionAlerts(previous, current);

  assert.equal(alerts.length, 2);
  assert.match(alerts[0].reason, /减仓保护|优先减仓|等待修复/);
  assert.equal(alerts[0].severity, "high");
});

test("buildAlertMessagePayload renders concise feishu-ready alert lines", () => {
  const payload = buildAlertMessagePayload([
    {
      symbol: "600519",
      name: "贵州茅台",
      severity: "high",
      reason: "持仓建议由 持有观察加仓 变为 减仓保护",
      adviceLabel: "减仓保护",
      profitPercent: 2.1
    }
  ]);

  assert.equal(payload.title, "持仓异动提醒");
  assert.equal(payload.lines.length >= 2, true);
  assert.match(payload.lines[1], /贵州茅台/);
});
