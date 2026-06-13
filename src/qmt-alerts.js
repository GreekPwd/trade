function safeNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function formatSigned(value, digits = 2) {
  const number = safeNumber(value);
  const sign = number > 0 ? "+" : "";
  return `${sign}${number.toFixed(digits)}`;
}

function buildChangeReason(previous, current) {
  if (!previous) {
    return `新增重点关注持仓，当前建议 ${current.advice?.adviceLabel || "继续观察"}`;
  }

  if (previous.advice?.adviceLabel !== current.advice?.adviceLabel) {
    return `持仓建议由 ${previous.advice?.adviceLabel || "未知"} 变为 ${current.advice?.adviceLabel || "继续观察"}`;
  }

  if ((current.advice?.priorityScore || 0) - (previous.advice?.priorityScore || 0) >= 20) {
    return `风险优先级上升到 ${current.advice?.priorityScore}`;
  }

  if (safeNumber(previous.profitPercent) > 0 && safeNumber(current.profitPercent) < 0) {
    return `收益率由盈利转为亏损 (${formatSigned(current.profitPercent)}%)`;
  }

  return `技术动作转为 ${current.analysis?.actionPlan?.actionLabel || "待观察"}`;
}

export function detectImportantPositionAlerts(previousPositions, currentPositions) {
  const previousMap = new Map((previousPositions || []).map((item) => [item.symbol, item]));
  const alerts = [];

  for (const current of currentPositions || []) {
    const previous = previousMap.get(current.symbol);
    const priorityScore = current.advice?.priorityScore || 0;
    const adviceChanged = previous && previous.advice?.adviceLabel !== current.advice?.adviceLabel;
    const priorityJump = previous && priorityScore - (previous.advice?.priorityScore || 0) >= 20;
    const turnedLoss = previous && safeNumber(previous.profitPercent) > 0 && safeNumber(current.profitPercent) < 0;
    const newHighRisk = !previous && priorityScore >= 80;

    if (!(adviceChanged || priorityJump || turnedLoss || newHighRisk)) {
      continue;
    }

    alerts.push({
      symbol: current.symbol,
      name: current.name || current.symbol,
      severity: priorityScore >= 80 ? "high" : "medium",
      reason: buildChangeReason(previous, current),
      adviceLabel: current.advice?.adviceLabel || "继续观察",
      profitPercent: current.profitPercent,
      current
    });
  }

  return alerts.sort((left, right) => {
    const severityRank = { high: 2, medium: 1, low: 0 };
    return severityRank[right.severity] - severityRank[left.severity];
  });
}

export function buildAlertMessagePayload(alerts) {
  const list = Array.isArray(alerts) ? alerts : [];

  return {
    title: "持仓异动提醒",
    lines: [
      `本次检测到 ${list.length} 条重要持仓异动。`,
      ...list.map((item) =>
        `${item.name}(${item.symbol})｜${item.adviceLabel}｜收益率 ${item.profitPercent == null ? "--" : `${formatSigned(item.profitPercent)}%`}｜${item.reason}`
      )
    ]
  };
}
