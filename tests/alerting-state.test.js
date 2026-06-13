import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAlertFingerprint,
  filterAlertsForDelivery,
  summarizeAlertLog
} from "../src/alerting-state.js";

test("buildAlertFingerprint stays stable for same symbol/advice/reason", () => {
  const first = buildAlertFingerprint({
    symbol: "600519",
    adviceLabel: "减仓保护",
    reason: "持仓建议由 持有观察加仓 变为 减仓保护"
  });
  const second = buildAlertFingerprint({
    symbol: "600519",
    adviceLabel: "减仓保护",
    reason: "持仓建议由 持有观察加仓 变为 减仓保护"
  });

  assert.equal(first, second);
});

test("filterAlertsForDelivery respects severity threshold and cooldown", () => {
  const now = 1700000600000
  const alerts = [
    {
      symbol: "600519",
      severity: "high",
      adviceLabel: "减仓保护",
      reason: "建议转弱"
    },
    {
      symbol: "300750",
      severity: "medium",
      adviceLabel: "高抛低吸观察",
      reason: "区间震荡"
    }
  ];
  const sentState = new Map([
    [buildAlertFingerprint(alerts[0]), now - 60 * 1000]
  ]);

  const result = filterAlertsForDelivery({
    alerts,
    sentState,
    now,
    cooldownMs: 10 * 60 * 1000,
    minimumSeverity: "high"
  });

  assert.equal(result.deliverable.length, 0);
  assert.equal(result.suppressed.length, 2);
});

test("summarizeAlertLog reports most recent entries first", () => {
  const result = summarizeAlertLog([
    {
      time: 1700000600000,
      symbol: "600519",
      name: "贵州茅台",
      severity: "high",
      adviceLabel: "减仓保护",
      reason: "建议转弱"
    },
    {
      time: 1700000500000,
      symbol: "300750",
      name: "宁德时代",
      severity: "medium",
      adviceLabel: "高抛低吸观察",
      reason: "区间震荡"
    }
  ]);

  assert.match(result.summary, /最近 2 条提醒/);
  assert.match(result.items[0], /贵州茅台/);
});
