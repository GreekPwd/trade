function round(value, digits = 2) {
  return Number(Number(value || 0).toFixed(digits));
}

export function deriveRiskTag(position) {
  const profitPercent = position.profitRate == null ? null : position.profitRate * 100;

  if (profitPercent != null && profitPercent <= -5) {
    return "弱势持仓";
  }

  if (profitPercent != null && profitPercent > 0) {
    return "盈利持仓";
  }

  if (position.availableVolume <= 0) {
    return "受限仓位";
  }

  return "观察持仓";
}

export function derivePositionAdvice(position) {
  const actionLabel = position.analysis?.actionPlan?.actionLabel || "";
  const trendState = position.analysis?.trend?.state || "";
  const profitPercent = Number(position.profitPercent || 0);
  let priorityScore = 40;
  let adviceLabel = "继续观察";
  let note = "持仓尚未出现明确信号冲突，继续跟踪量价与支撑位。";

  if (position.riskTag === "弱势持仓" || actionLabel === "等待修复" || trendState === "观望") {
    priorityScore = 88;
    adviceLabel = profitPercent > 0 ? "减仓保护" : "优先减仓";
    note = profitPercent > 0
      ? "浮盈持仓但技术面转弱，优先锁定部分利润，避免盈利回吐。"
      : "持仓已弱于当前结构，优先降低风险暴露，避免被动承受回撤。";
  } else if (actionLabel === "区间观察") {
    priorityScore = 62;
    adviceLabel = "高抛低吸观察";
    note = "处于支撑与压力之间，先观察区间是否破位，不在中部随意加仓。";
  } else if (actionLabel === "可低吸") {
    priorityScore = 36;
    adviceLabel = "持有等待低吸位";
    note = "结构仍可维持，若回踩关键支撑且承接稳定，可考虑小幅优化持仓成本。";
  } else if (actionLabel === "可突破跟随" && trendState === "多头趋势") {
    priorityScore = 24;
    adviceLabel = "持有观察加仓";
    note = "趋势与动能一致，保留强势持仓，放量突破后再考虑加仓。";
  }

  if (position.availableVolume <= 0) {
    priorityScore += 5;
    note += " 当前可用股数受限，操作前留意可卖数量。";
  }

  return {
    adviceLabel,
    priorityScore,
    note
  };
}

export function deriveProfitPercent(profitRate) {
  return profitRate == null ? null : round(profitRate * 100, 2);
}
