export function evaluateStrategy({ preset, technicalPlan, executionMode = "mock", risk = {} }) {
  if (executionMode === "live") {
    return {
      action: "BLOCK",
      blocked: true,
      blockCode: "LIVE_TRADING_DISABLED",
      executionMode,
      confidence: 0,
      reasons: ["第一版平台禁止实盘下单，必须先完成登录和人工验证。"]
    };
  }

  const reasons = [];
  const maxPositionPercent = Number(risk.maxPositionPercent ?? 30);
  const score = Number(technicalPlan.technicalScore ?? 0);
  const actionable = Boolean(technicalPlan.risk?.isActionable);
  const actionLabel = technicalPlan.actionPlan?.actionLabel || "等待";
  let action = "WATCH";

  if (!actionable || actionLabel.includes("等待")) {
    reasons.push("趋势或动能未修复，策略只给观察信号。");
  } else if (score >= (preset?.minScore ?? 70) && maxPositionPercent > 0) {
    action = actionLabel.includes("突破") ? "BUY_BREAKOUT" : "BUY_PAPER";
    reasons.push(`${preset?.name || "策略"}满足技术分和风控条件。`);
  } else {
    reasons.push("技术分或仓位上限不足，保持观察。");
  }

  reasons.push(`当前技术分 ${score}，动作标签 ${actionLabel}。`);

  return {
    action,
    blocked: false,
    blockCode: "",
    executionMode,
    confidence: Math.min(100, Math.max(0, score)),
    maxPositionPercent,
    reasons
  };
}
