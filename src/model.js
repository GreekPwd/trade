const MARKET_WEIGHTS = {
  trend: 0.24,
  turnover: 0.18,
  northbound: 0.15,
  limitBreakout: 0.16,
  breadth: 0.15,
  policy: 0.12
};

export {
  buildQuantStrategyDashboard,
  calculateFactorScores,
  classifyRotationPhase,
  rankSectorsByStrength,
  sizeRiskBudget
} from "./quant-strategy.js";

function clampNumber(value, min, max, fallback) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, parsed));
}

function round(value, digits = 1) {
  return Number(value.toFixed(digits));
}

function normalizeWeights(weights) {
  const total = Object.values(weights).reduce((sum, value) => sum + value, 0);

  if (!total) {
    return Object.fromEntries(
      Object.keys(weights).map((key) => [key, 1 / Object.keys(weights).length])
    );
  }

  return Object.fromEntries(
    Object.entries(weights).map(([key, value]) => [key, value / total])
  );
}

export function classifyMarketRegime(inputs) {
  const safeInputs = {
    trend: clampNumber(inputs.trend, 0, 100, 50),
    turnover: clampNumber(inputs.turnover, 0, 100, 50),
    northbound: clampNumber(inputs.northbound, 0, 100, 50),
    limitBreakout: clampNumber(inputs.limitBreakout, 0, 100, 50),
    breadth: clampNumber(inputs.breadth, 0, 100, 50),
    policy: clampNumber(inputs.policy, 0, 100, 50)
  };

  const score = round(
    Object.entries(MARKET_WEIGHTS).reduce(
      (sum, [key, weight]) => sum + safeInputs[key] * weight,
      0
    )
  );

  if (score >= 75) {
    return {
      score,
      mode: "进攻",
      bias: safeInputs.trend >= 75 ? "主线趋势" : "龙头抱团",
      note: "允许提高仓位，但只围绕最强主线做跟随。"
    };
  }

  if (score >= 56) {
    return {
      score,
      mode: "均衡",
      bias: safeInputs.breadth >= 60 ? "板块轮动" : "热点试错",
      note: "仓位中性，追求高胜率而不是高频出手。"
    };
  }

  return {
    score,
    mode: "防守",
    bias: "控制回撤",
    note: "缩小试错，等待情绪和量能重新修复。"
  };
}

export function rankCandidates(candidates, weights) {
  const normalized = normalizeWeights(weights);

  return [...candidates]
    .map((candidate) => {
      const score =
        candidate.theme * normalized.theme +
        candidate.volumePrice * normalized.volumePrice +
        candidate.earnings * normalized.earnings +
        candidate.chips * normalized.chips +
        candidate.catalyst * normalized.catalyst;

      return {
        ...candidate,
        score: round(score)
      };
    })
    .sort((left, right) => right.score - left.score);
}

export function blendCandidateScore(baseScore, technicalScore, marketMode = "均衡") {
  const technicalWeight = marketMode === "进攻" ? 0.3 : marketMode === "防守" ? 0.45 : 0.35;
  const baseWeight = 1 - technicalWeight;

  return round(baseScore * baseWeight + technicalScore * technicalWeight);
}

export function rankCandidateSelections(candidates, marketMode = "均衡") {
  return [...candidates]
    .map((candidate) => ({
      ...candidate,
      combinedScore: blendCandidateScore(candidate.score, candidate.technicalScore, marketMode)
    }))
    .sort((left, right) => right.combinedScore - left.combinedScore);
}

export function buildPositionPlan(options) {
  const capital = clampNumber(options.capital, 0, Number.MAX_SAFE_INTEGER, 0);
  const riskPercent = clampNumber(options.riskPercent, 0.1, 5, 1);
  const stopLossPercent = clampNumber(options.stopLossPercent, 0.5, 20, 5);
  const entryPrice = clampNumber(options.entryPrice, 0.01, Number.MAX_SAFE_INTEGER, 1);
  const conviction = clampNumber(options.conviction, 0.2, 1, 0.7);
  const marketMode = options.marketMode || "均衡";
  const setupScore = clampNumber(options.setupScore, 0, 100, 100);

  if (capital < 10000) {
    return {
      capital,
      maxLoss: 0,
      stopLossPercent,
      conviction,
      positionShares: 0,
      positionValue: 0,
      expectedLoss: 0,
      cashBuffer: capital,
      isProtected: true,
      protectionReason: "capital",
      protectionMessage: "账户资金或风险参数不足，先修正计划，再考虑开仓。",
      addOnRule: "暂停加仓，先校准资金和止损参数",
      reduceRule: "当前不交易，保留现金等待下一次机会"
    };
  }

  if (riskPercent <= 0.5 && stopLossPercent >= 12) {
    return {
      capital,
      maxLoss: round(capital * (riskPercent / 100), 0),
      stopLossPercent,
      conviction,
      positionShares: 0,
      positionValue: 0,
      expectedLoss: 0,
      cashBuffer: capital,
      isProtected: true,
      protectionReason: "risk",
      protectionMessage: "这组参数意味着容错很低、止损又过宽，空仓等待比勉强出手更优。",
      addOnRule: "放弃加仓，等待更清晰的进场结构",
      reduceRule: "不交易也是策略，先等信号和盈亏比修复"
    };
  }

  if (marketMode === "防守" && setupScore < 86) {
    return {
      capital,
      maxLoss: round(capital * (riskPercent / 100), 0),
      stopLossPercent,
      conviction,
      positionShares: 0,
      positionValue: 0,
      expectedLoss: 0,
      cashBuffer: capital,
      isProtected: true,
      protectionReason: "setup",
      protectionMessage: "当前处于防守环境，候选强度也不够，空仓也是策略，先等待更硬的修复信号。",
      addOnRule: "取消加仓计划，等待市场和个股共振转强",
      reduceRule: "今天以观察为主，不为低质量 setup 勉强开仓"
    };
  }

  const maxLoss = round(capital * (riskPercent / 100), 0);
  const rawPositionValue = maxLoss / (stopLossPercent / 100);
  const cappedPositionValue = Math.min(capital * conviction, rawPositionValue * conviction);
  const boardLotShares = Math.max(0, Math.floor(cappedPositionValue / entryPrice / 100) * 100);
  const positionValue = round(boardLotShares * entryPrice, 0);
  const expectedLoss = round(positionValue * (stopLossPercent / 100), 0);

  return {
    capital,
    maxLoss,
    stopLossPercent,
    conviction,
    positionShares: boardLotShares,
    positionValue,
    expectedLoss,
    cashBuffer: round(Math.max(capital - positionValue, 0), 0),
    isProtected: false,
    protectionReason: "",
    protectionMessage: "",
    addOnRule: conviction >= 0.85 ? "突破并放量后可加仓 20%" : "首笔为主，确认后再加仓",
    reduceRule: expectedLoss >= maxLoss ? "触发止损立刻减仓" : "跌破计划位先减半，再评估"
  };
}
