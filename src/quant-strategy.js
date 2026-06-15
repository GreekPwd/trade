const TRADING_DAYS = 250;

function toNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function round(value, digits = 2) {
  return Number(toNumber(value).toFixed(digits));
}

function average(values) {
  const usable = values.filter((value) => Number.isFinite(value));
  return usable.length ? usable.reduce((sum, value) => sum + value, 0) / usable.length : 0;
}

function stddev(values) {
  const usable = values.filter((value) => Number.isFinite(value));

  if (usable.length < 2) {
    return 0;
  }

  const mean = average(usable);
  const variance = usable.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (usable.length - 1);
  return Math.sqrt(variance);
}

function pctChange(values, periods) {
  if (!Array.isArray(values) || values.length <= periods) {
    return 0;
  }

  const now = toNumber(values.at(-1));
  const then = toNumber(values.at(-1 - periods));

  if (then <= 0) {
    return 0;
  }

  return now / then - 1;
}

function rollingMean(values, window) {
  return values.map((_, index) => {
    if (index + 1 < window) {
      return null;
    }

    return average(values.slice(index + 1 - window, index + 1));
  });
}

function dailyReturns(closes) {
  const result = [];

  for (let index = 1; index < closes.length; index += 1) {
    const previous = closes[index - 1];
    const current = closes[index];

    if (previous > 0) {
      result.push(current / previous - 1);
    }
  }

  return result;
}

function zScoreRows(rows, keys) {
  const stats = Object.fromEntries(
    keys.map((key) => {
      const values = rows.map((row) => row[key]).filter((value) => Number.isFinite(value));
      return [key, { mean: average(values), sd: stddev(values) }];
    })
  );

  return rows.map((row) => {
    const z = {};

    for (const key of keys) {
      const { mean, sd } = stats[key];
      z[key] = sd > 0 ? (row[key] - mean) / sd : 0;
    }

    return { ...row, z };
  });
}

function normalizeCandles(candles = []) {
  return (Array.isArray(candles) ? candles : [])
    .map((item) => ({
      ...item,
      close: toNumber(item.close, NaN),
      volume: toNumber(item.volume, 0),
      amount: toNumber(item.amount, NaN)
    }))
    .filter((item) => Number.isFinite(item.close) && item.close > 0);
}

function buildEqualWeightBenchmark(sectors) {
  const usable = sectors.map((sector) => normalizeCandles(sector.candles));
  const minLength = Math.min(...usable.map((items) => items.length));

  if (!Number.isFinite(minLength) || minLength <= 0) {
    return [];
  }

  return Array.from({ length: minLength }, (_, offset) => {
    const closes = usable.map((items) => items[items.length - minLength + offset].close);
    const volumes = usable.map((items) => items[items.length - minLength + offset].volume);
    return {
      close: average(closes),
      volume: average(volumes)
    };
  });
}

function sectorStrengthRow(sector, benchmark) {
  const candles = normalizeCandles(sector.candles);
  const closes = candles.map((item) => item.close);
  const volumes = candles.map((item) => item.volume);
  const benchmarkCloses = normalizeCandles(benchmark).map((item) => item.close);

  if (closes.length < 70 || benchmarkCloses.length < 70) {
    return null;
  }

  const alignedCloses = closes.slice(-benchmarkCloses.length);
  const mom21 = pctChange(alignedCloses, 21);
  const sectorRet60 = pctChange(alignedCloses, 60);
  const benchmarkRet60 = pctChange(benchmarkCloses, 60);
  const recentVolume = average(volumes.slice(-5));
  const longVolume = average(volumes.slice(-60));

  return {
    name: sector.name,
    memberCount: toNumber(sector.memberCount, 0),
    mom21,
    relativeStrength60: sectorRet60 - benchmarkRet60,
    volumeRatio: longVolume > 0 ? recentVolume / longVolume : 0
  };
}

export function rankSectorsByStrength(sectors = []) {
  const benchmark = buildEqualWeightBenchmark(sectors);
  const rows = sectors
    .map((sector) => sectorStrengthRow(sector, benchmark))
    .filter(Boolean);

  const scored = zScoreRows(rows, ["mom21", "relativeStrength60", "volumeRatio"])
    .map((row) => ({
      ...row,
      score: average([row.z.mom21, row.z.relativeStrength60, row.z.volumeRatio])
    }))
    .sort((left, right) => right.score - left.score)
    .map((row, index) => ({
      name: row.name,
      rank: index + 1,
      score: round(row.score, 3),
      mom21: round(row.mom21, 4),
      relativeStrength60: round(row.relativeStrength60, 4),
      volumeRatio: round(row.volumeRatio, 2),
      memberCount: row.memberCount
    }));

  return scored;
}

function sign(value, threshold = 0) {
  if (!Number.isFinite(value)) {
    return 0;
  }

  if (value > threshold) {
    return 1;
  }

  if (value < -threshold) {
    return -1;
  }

  return 0;
}

export function classifyRotationPhase(closeSeries, { rocThreshold = 0.005, accelThreshold = 0 } = {}) {
  const closes = (Array.isArray(closeSeries) ? closeSeries : [])
    .map((value) => toNumber(value, NaN))
    .filter((value) => Number.isFinite(value) && value > 0);

  if (closes.length < 30) {
    return {
      phase: "neutral",
      label: "样本不足",
      action: "观望",
      velocity: 0,
      acceleration: 0
    };
  }

  const ma20 = rollingMean(closes, 20);
  const lastMa20 = ma20.at(-1);
  const previousMa20 = ma20.at(-2);
  const priorMa20 = ma20.at(-3);
  const roc20 = pctChange(closes, 20);
  const ma20Slope = lastMa20 && previousMa20 ? lastMa20 / previousMa20 - 1 : 0;
  const previousSlope = previousMa20 && priorMa20 ? previousMa20 / priorMa20 - 1 : 0;
  const ma20Accel = ma20Slope - previousSlope;
  const recentSlope = closes.length > 10 ? (closes.at(-1) - closes.at(-11)) / 10 : 0;
  const priorSlope = closes.length > 20 ? (closes.at(-11) - closes.at(-21)) / 10 : 0;
  const priceAccel = recentSlope - priorSlope;
  const velocityScore = sign(roc20, rocThreshold) * 2 + sign(ma20Slope, accelThreshold);
  const accelScore = sign(ma20Accel, accelThreshold) + sign(priceAccel, accelThreshold) * 2;
  const velocity = velocityScore > 0 ? 1 : velocityScore < 0 ? -1 : 0;
  const acceleration = accelScore > 0 ? 1 : accelScore < 0 ? -1 : 0;

  const phaseMap = {
    accel_up: { label: "加速上涨", action: "追踪/持有" },
    decel_up: { label: "减速上涨", action: "减仓/观望" },
    accel_down: { label: "加速下跌", action: "清仓/不接刀" },
    decel_down: { label: "减速下跌", action: "小仓试探/等右侧" },
    neutral: { label: "震荡", action: "观望" }
  };

  let phase = "neutral";
  if (velocity > 0 && acceleration > 0) {
    phase = "accel_up";
  } else if (velocity > 0 && acceleration < 0) {
    phase = "decel_up";
  } else if (velocity < 0 && acceleration < 0) {
    phase = "accel_down";
  } else if (velocity < 0 && acceleration > 0) {
    phase = "decel_down";
  }

  return {
    phase,
    label: phaseMap[phase].label,
    action: phaseMap[phase].action,
    velocity,
    acceleration,
    roc20: round(roc20, 4),
    ma20Slope: round(ma20Slope, 4),
    ma20Accel: round(ma20Accel, 4)
  };
}

function calculateRawFactors(candidate) {
  const candles = normalizeCandles(candidate.candles);
  const closes = candles.map((item) => item.close);
  const volumes = candles.map((item) => item.volume);
  const returns = dailyReturns(closes);

  if (closes.length < 70) {
    return null;
  }

  const volatility20 = stddev(returns.slice(-20)) * Math.sqrt(TRADING_DAYS);
  const volatility60 = stddev(returns.slice(-60)) * Math.sqrt(TRADING_DAYS);
  const recentVolume = average(volumes.slice(-20));
  const longVolume = average(volumes.slice(-60));
  const ma20 = average(closes.slice(-20));
  const delta = closes.slice(-15).map((close, index, list) => index === 0 ? 0 : close - list[index - 1]);
  const gains = delta.filter((value) => value > 0);
  const losses = delta.filter((value) => value < 0).map(Math.abs);
  const avgGain = average(gains);
  const avgLoss = average(losses);
  const rs = avgLoss > 0 ? avgGain / avgLoss : avgGain > 0 ? 100 : 1;
  const rsi = 100 - 100 / (1 + rs);
  const amount = toNumber(candidate.amount, recentVolume * closes.at(-1));
  const turnProxy = longVolume > 0 ? recentVolume / longVolume : 0;

  return {
    mom1m: pctChange(closes, 21),
    mom3m: pctChange(closes, 63),
    mom6m: closes.length > 126 ? pctChange(closes, 126) : pctChange(closes, 63),
    reversal5d: -pctChange(closes, 5),
    volatility20: -volatility20,
    volatility60: -volatility60,
    liquidity20: -Math.log(Math.max(amount, 1)),
    turnover20: -turnProxy,
    rsi14: rsi - 50,
    bias20: ma20 > 0 ? -((closes.at(-1) - ma20) / ma20) : 0
  };
}

const DEFAULT_FACTOR_WEIGHTS = {
  mom1m: 1.5,
  mom3m: 2,
  mom6m: 1.4,
  reversal5d: 0.35,
  volatility20: 0.45,
  volatility60: 0.35,
  liquidity20: 0.2,
  turnover20: 0.2,
  rsi14: 1,
  bias20: 0.35
};

export function calculateFactorScores(candidates = [], { weights = DEFAULT_FACTOR_WEIGHTS } = {}) {
  const factorKeys = [
    "mom1m",
    "mom3m",
    "mom6m",
    "reversal5d",
    "volatility20",
    "volatility60",
    "liquidity20",
    "turnover20",
    "rsi14",
    "bias20"
  ];
  const rows = candidates
    .map((candidate) => {
      const factors = calculateRawFactors(candidate);
      return factors ? { ...candidate, factors } : null;
    })
    .filter(Boolean);
  const flatRows = rows.map((row) => ({ ...row, ...row.factors }));
  const scored = zScoreRows(flatRows, factorKeys)
    .map((row) => {
      const activeWeights = Object.fromEntries(factorKeys.map((key) => [key, toNumber(weights[key], 0)]));
      const weightSum = Object.values(activeWeights).reduce((sum, value) => sum + Math.abs(value), 0) || factorKeys.length;
      const alphaScore = factorKeys.reduce((sum, key) => sum + row.z[key] * activeWeights[key], 0) / weightSum;

      return {
        symbol: row.symbol,
        name: row.name,
        sector: row.sector || "未分组",
        alphaScore,
        factors: row.factors
      };
    })
    .sort((left, right) => right.alphaScore - left.alphaScore)
    .map((row, index) => ({
      ...row,
      rank: index + 1,
      alphaScore: round(row.alphaScore, 3),
      factors: Object.fromEntries(Object.entries(row.factors).map(([key, value]) => [key, round(value, 4)]))
    }));

  return scored;
}

function marketRiskPercent(mode) {
  if (mode === "进攻" || mode === "攻势") {
    return 0.012;
  }

  if (mode === "防御") {
    return 0.006;
  }

  return 0.009;
}

export function sizeRiskBudget({
  capital,
  marketMode = "均衡",
  positions = [],
  singleRiskPercent = 0.003,
  sectorRiskPercent = 0.005
} = {}) {
  const safeCapital = Math.max(0, toNumber(capital));
  const totalRiskBudget = round(safeCapital * marketRiskPercent(marketMode), 0);
  const singleRiskCap = round(safeCapital * singleRiskPercent, 0);
  const sectorRiskCap = round(safeCapital * sectorRiskPercent, 0);
  const sectorUsage = {};

  const items = [...positions]
    .sort((left, right) => toNumber(right.alphaScore) - toNumber(left.alphaScore))
    .map((position) => {
      const entryPrice = Math.max(0.01, toNumber(position.entryPrice));
      const stopLossPrice = Math.max(0, toNumber(position.stopLossPrice));
      const riskPerShare = Math.max(entryPrice - stopLossPrice, entryPrice * 0.03);
      const sector = position.sector || "未分组";
      const conviction = Math.min(1, Math.max(0.2, toNumber(position.conviction, 0.6)));
      const qualityMultiplier = Math.max(0.25, Math.min(1, 0.5 + toNumber(position.alphaScore) / 3));
      const desiredRisk = Math.min(singleRiskCap, totalRiskBudget * conviction * qualityMultiplier);
      const sectorRemaining = Math.max(0, sectorRiskCap - toNumber(sectorUsage[sector]));
      const allocatedRisk = Math.min(desiredRisk, sectorRemaining);
      const shares = Math.floor((allocatedRisk / riskPerShare) / 100) * 100;
      const expectedLoss = round(shares * riskPerShare, 0);
      sectorUsage[sector] = round(toNumber(sectorUsage[sector]) + expectedLoss, 0);
      const action = shares > 0 && toNumber(position.alphaScore) >= 0.35 ? "allow" : "skip";

      return {
        symbol: position.symbol,
        sector,
        action,
        shares,
        positionValue: round(shares * entryPrice, 0),
        expectedLoss,
        riskPerShare: round(riskPerShare, 2),
        reason: action === "allow" ? "通过单票和行业风险预算" : "因子分或风险预算不足"
      };
    });

  return {
    capital: safeCapital,
    marketMode,
    totalRiskBudget,
    singleRiskCap,
    sectorRiskCap,
    sectorUsage,
    items
  };
}

export function buildQuantStrategyDashboard({
  sectors = [],
  candidates = [],
  capital = 0,
  marketMode = "均衡"
} = {}) {
  const topSectors = rankSectorsByStrength(sectors).map((sector) => {
    const source = sectors.find((item) => item.name === sector.name);
    const phase = classifyRotationPhase(normalizeCandles(source?.candles).map((item) => item.close));
    return { ...sector, phase };
  });
  const picks = calculateFactorScores(candidates);
  const pickInputs = picks.slice(0, 8).map((pick) => {
    const source = candidates.find((candidate) => candidate.symbol === pick.symbol) || {};
    const candles = normalizeCandles(source.candles);
    const close = candles.at(-1)?.close ?? 0;
    return {
      symbol: pick.symbol,
      sector: pick.sector,
      entryPrice: close,
      stopLossPrice: close * 0.94,
      conviction: Math.min(1, Math.max(0.35, 0.55 + pick.alphaScore / 4)),
      alphaScore: pick.alphaScore
    };
  });
  const riskPlan = sizeRiskBudget({ capital, marketMode, positions: pickInputs });
  const leader = topSectors[0]?.name || "暂无强势板块";
  const pickText = picks[0] ? `${picks[0].symbol} ${picks[0].name}` : "暂无候选股";

  return {
    topSectors,
    picks,
    riskPlan,
    summary: `板块主线关注 ${leader}；多因子优先 ${pickText}；风险预算按${marketMode}模式限制单票、行业和组合暴露。`
  };
}
