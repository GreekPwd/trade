function round(value, digits = 2) {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return 0;
  }

  return Number(number.toFixed(digits));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function percent(value) {
  return `${round(value, 1)}%`;
}

function formatPrice(value) {
  return `${round(value).toFixed(2)} 元`;
}

function average(values) {
  if (!values.length) {
    return 0;
  }

  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function isUsablePrice(value) {
  return Number.isFinite(value) && value > 0;
}

function uniquePrices(values) {
  const seen = new Set();

  return values
    .filter(isUsablePrice)
    .map((value) => round(value))
    .filter((value) => {
      if (seen.has(value)) {
        return false;
      }

      seen.add(value);
      return true;
    });
}

function safeVolumeRatio(lastVolume, avgVolume) {
  if (!Number.isFinite(lastVolume) || !Number.isFinite(avgVolume) || avgVolume <= 0) {
    return lastVolume > 0 ? 1 : 0;
  }

  return lastVolume / avgVolume;
}

function findSwingLows(candles) {
  const results = [];

  for (let index = 2; index < candles.length - 2; index += 1) {
    const current = candles[index];

    if (
      current.low <= candles[index - 1].low &&
      current.low <= candles[index - 2].low &&
      current.low <= candles[index + 1].low &&
      current.low <= candles[index + 2].low
    ) {
      results.push(current.low);
    }
  }

  return results;
}

function findSwingHighs(candles) {
  const results = [];

  for (let index = 2; index < candles.length - 2; index += 1) {
    const current = candles[index];

    if (
      current.high >= candles[index - 1].high &&
      current.high >= candles[index - 2].high &&
      current.high >= candles[index + 1].high &&
      current.high >= candles[index + 2].high
    ) {
      results.push(current.high);
    }
  }

  return results;
}

function buildPriceLevels({ candles, close, ema10Value, ema20Value, atrValue, firstTarget }) {
  const recent20 = candles.slice(-20);
  const recent40 = candles.slice(-40);
  const swingLows = findSwingLows(recent20);
  const swingHighs = findSwingHighs(recent20);
  const recentLow20 = Math.min(...recent20.map((item) => item.low));
  const recentHigh20 = Math.max(...recent20.map((item) => item.high));
  const recentHigh40 = Math.max(...recent40.map((item) => item.high));
  const secondSupportBase = swingLows.length ? swingLows[swingLows.length - 1] : recentLow20;
  const firstResistanceBase = swingHighs.length ? swingHighs[swingHighs.length - 1] : recentHigh20;
  const supportCandidates = uniquePrices([
    Math.min(ema10Value, close - atrValue * 0.15),
    close - atrValue * 0.5,
    ema20Value,
    secondSupportBase,
    recentLow20
  ])
    .filter((price) => price <= close)
    .sort((left, right) => right - left);
  const supportOne = supportCandidates[0] ?? round(Math.max(close - atrValue * 0.5, 0.01));
  const supportTwo = supportCandidates.find((price) => price < supportOne) ??
    round(Math.max(Math.min(ema20Value, supportOne - atrValue), 0.01));
  const invalidation = round(Math.min(supportTwo, close - atrValue * 1.5));
  const resistanceCandidates = uniquePrices([
    Math.max(firstResistanceBase, close + atrValue * 0.25),
    firstTarget,
    recentHigh20,
    recentHigh40
  ])
    .filter((price) => price >= close)
    .sort((left, right) => left - right);
  const resistanceOne = resistanceCandidates[0] ?? round(close + atrValue * 0.25);
  const resistanceTwo = resistanceCandidates.find((price) => price > resistanceOne) ??
    round(Math.max(firstTarget, resistanceOne + atrValue));

  return {
    support: [
      { label: "第一支撑", price: supportOne },
      { label: "第二支撑", price: supportTwo }
    ],
    resistance: [
      { label: "第一压力", price: resistanceOne },
      { label: "第二压力", price: resistanceTwo }
    ],
    invalidation
  };
}

function buildActionPlan({
  trendState,
  close,
  volumeRatio,
  supportOne,
  supportTwo,
  resistanceOne,
  invalidation,
  actionable
}) {
  if (!actionable || trendState === "观望") {
    return {
      actionLabel: close <= invalidation ? "减仓/离场" : "等待修复",
      nextSteps: [
        "等待价格重新站回 10 日与 20 日均线附近并确认承接。",
        "只有量能恢复、MACD 与 RSI 同步改善后再考虑重新纳入观察。"
      ]
    };
  }

  if (close <= supportOne * 1.01) {
    return {
      actionLabel: "可低吸",
      nextSteps: [
        `靠近第一支撑 ${formatPrice(supportOne)} 附近观察承接，缩量回踩更优。`,
        `若跌破第二支撑 ${formatPrice(supportTwo)}，停止低吸并执行风控。`
      ]
    };
  }

  if (close >= resistanceOne * 0.99 && volumeRatio >= 1.05) {
    return {
      actionLabel: "可突破跟随",
      nextSteps: [
        `放量突破 ${formatPrice(resistanceOne)} 后跟随，不在无量脉冲里抢价。`,
        `突破后若回落跌回 ${formatPrice(supportOne)} 下方，降低仓位或退出。`
      ]
    };
  }

  return {
    actionLabel: "区间观察",
    nextSteps: [
      `当前更像支撑 ${formatPrice(supportOne)} 与压力 ${formatPrice(resistanceOne)} 之间的整理区间。`,
      "不在区间中部追价，优先等待回踩承接或放量突破。"
    ]
  };
}

function deriveTrendState(close, ema10, ema20, rsiValue, macdHistogram) {
  if (close > ema10 && ema10 > ema20 && rsiValue >= 55 && macdHistogram >= -0.02) {
    return "多头趋势";
  }

  if (close >= ema20 && rsiValue >= 48) {
    return "震荡偏强";
  }

  return "观望";
}

function buildReasons({
  close,
  ema10,
  ema20,
  rsiValue,
  macdLine,
  signalLine,
  atrValue,
  avgVolume,
  lastVolume,
  sector
}) {
  const reasons = [];

  if (close > ema10 && ema10 > ema20) {
    reasons.push(`价格站上短中期均线，${sector} 方向保持趋势多头结构。`);
  }

  if (rsiValue >= 55 && rsiValue <= 75) {
    reasons.push(`RSI 处于 ${round(rsiValue, 1)}，说明动能偏强但尚未进入极端拥挤区。`);
  } else if (rsiValue < 45) {
    reasons.push(`RSI 仅 ${round(rsiValue, 1)}，动能不足，优先等待右侧确认。`);
  }

  if (macdLine >= signalLine) {
    reasons.push("MACD 快线位于慢线之上，趋势延续概率优于盲目抄底。");
  } else {
    reasons.push("MACD 尚未重新金叉，追价胜率偏低。");
  }

  if (lastVolume > avgVolume) {
    reasons.push("最新量能高于近阶段均值，说明突破或承接更容易获得确认。");
  } else {
    reasons.push("量能尚未明显放大，若买入更适合等突破确认而不是提前赌。");
  }

  reasons.push(`ATR 约为 ${round(atrValue, 2)}，适合把止损缓冲设在正常波动之外，而不是贴得过近。`);

  return reasons;
}

function buildTrendEvidence({
  close,
  ema10,
  ema20,
  rsiValue,
  macdLine,
  signalLine,
  volumeRatio
}) {
  const evidence = [];

  if (close > ema10 && ema10 > ema20) {
    evidence.push("价格站上 10 / 20 日均线，短中期均线保持多头排列。");
  } else if (close >= ema20) {
    evidence.push("价格仍在 20 日均线之上，但均线多头排列还不够完整。");
  } else {
    evidence.push("价格尚未有效站稳 20 日均线，多头趋势基础偏弱。");
  }

  if (rsiValue >= 55) {
    evidence.push(`RSI ${round(rsiValue, 1)} 位于强势区间，动能偏多。`);
  } else if (rsiValue >= 48) {
    evidence.push(`RSI ${round(rsiValue, 1)} 处于中性偏强区，动能刚开始恢复。`);
  } else {
    evidence.push(`RSI ${round(rsiValue, 1)} 偏弱，说明趋势尚未完全走强。`);
  }

  if (macdLine >= signalLine) {
    evidence.push("MACD 快线高于慢线，趋势延续概率优于单纯反弹。");
  } else {
    evidence.push("MACD 仍未重新占优，多头延续性需要继续确认。");
  }

  if (volumeRatio >= 1.05) {
    evidence.push(`量能比 ${round(volumeRatio, 2)}，成交承接高于近阶段均值。`);
  } else {
    evidence.push(`量能比 ${round(volumeRatio, 2)}，量能未明显放大，突破确认还需等待。`);
  }

  return evidence;
}

function deriveTechnicalLabel(score) {
  if (score >= 88) {
    return "A 级 setup";
  }

  if (score >= 78) {
    return "B+ 级 setup";
  }

  if (score >= 68) {
    return "B 级观察";
  }

  if (score >= 58) {
    return "C 级等待";
  }

  return "观望候选";
}

function scoreTechnicalSetup({
  trendState,
  rsiValue,
  macdHistogram,
  volumeRatio,
  rewardMultiple,
  actionable
}) {
  let score = trendState === "多头趋势" ? 76 : trendState === "震荡偏强" ? 63 : 42;

  if (rsiValue >= 55 && rsiValue <= 70) {
    score += 8;
  } else if (rsiValue > 70) {
    score += 2;
  } else if (rsiValue < 45) {
    score -= 7;
  }

  if (macdHistogram >= 0) {
    score += 6;
  } else if (macdHistogram < -0.05) {
    score -= 6;
  }

  if (volumeRatio >= 1.05) {
    score += 5;
  } else if (volumeRatio < 0.95) {
    score -= 4;
  }

  if (rewardMultiple >= 2.5) {
    score += 6;
  } else if (rewardMultiple >= 1.8) {
    score += 3;
  } else {
    score -= 4;
  }

  score += actionable ? 4 : -8;

  return round(clamp(score, 0, 100), 1);
}

export function buildTechnicalTradePlanFromIndicators(stock, indicators) {
  const {
    close,
    ema10Value,
    ema20Value,
    rsiValue,
    atrValue,
    macdValue,
    avgVolume,
    lastVolume,
    candles = []
  } = indicators;

  const trendState = deriveTrendState(
    close,
    ema10Value,
    ema20Value,
    rsiValue,
    macdValue.histogram ?? 0
  );

  const actionable = trendState !== "观望";
  const volumeRatio = safeVolumeRatio(lastVolume, avgVolume);
  const pullbackEntry = round(Math.min(close, Math.max(ema10Value, close - atrValue * 0.35)));
  const breakoutEntry = round(close + atrValue * 0.25);
  const stopLoss = round(Math.min(ema20Value, pullbackEntry - atrValue * 1.2));
  const riskPerShare = Math.max(pullbackEntry - stopLoss, atrValue * 0.8);
  const firstTarget = round(pullbackEntry + riskPerShare * 1.8);
  const secondTarget = round(pullbackEntry + riskPerShare * 3);
  const rewardMultiple = round((firstTarget - pullbackEntry) / Math.max(riskPerShare, 0.01), 2);
  const priceLevels = buildPriceLevels({
    candles: candles.length ? candles : [
      { low: Math.min(close, ema20Value), high: Math.max(close, firstTarget) }
    ],
    close,
    ema10Value,
    ema20Value,
    atrValue,
    firstTarget
  });
  const actionPlan = buildActionPlan({
    trendState,
    close,
    volumeRatio,
    supportOne: priceLevels.support[0].price,
    supportTwo: priceLevels.support[1].price,
    resistanceOne: priceLevels.resistance[0].price,
    invalidation: priceLevels.invalidation,
    actionable
  });

  const reasons = buildReasons({
    close,
    ema10: ema10Value,
    ema20: ema20Value,
    rsiValue,
    macdLine: macdValue.MACD ?? 0,
    signalLine: macdValue.signal ?? 0,
    atrValue,
    avgVolume,
    lastVolume,
    sector: stock.sector
  });
  const trendEvidence = buildTrendEvidence({
    close,
    ema10: ema10Value,
    ema20: ema20Value,
    rsiValue,
    macdLine: macdValue.MACD ?? 0,
    signalLine: macdValue.signal ?? 0,
    volumeRatio: lastVolume / avgVolume
  });

  const technicalScore = scoreTechnicalSetup({
    trendState,
    rsiValue,
    macdHistogram: macdValue.histogram ?? 0,
    volumeRatio,
    rewardMultiple,
    actionable
  });
  const technicalLabel = deriveTechnicalLabel(technicalScore);

  const executionSummary = actionable
    ? `买点优先看 ${formatPrice(pullbackEntry)} 附近的回踩承接，或 ${formatPrice(breakoutEntry)} 上方的放量突破；止损放在 ${formatPrice(stopLoss)}，第一止盈看 ${formatPrice(firstTarget)}。`
    : `当前趋势与动能不够同步，优先观望或空仓等待，不在 ${formatPrice(close)} 一带勉强开仓。`;

  return {
    name: stock.name,
    sector: stock.sector,
    latestClose: round(close),
    trend: {
      state: trendState,
      ema10: round(ema10Value),
      ema20: round(ema20Value),
      rsi: round(rsiValue),
      macd: round(macdValue.MACD ?? 0, 3),
      histogram: round(macdValue.histogram ?? 0, 3),
      volumeRatio: round(volumeRatio, 2)
    },
    technicalScore,
    technicalLabel,
    trendEvidence,
    reasons,
    buyPlan: {
      primaryEntry: pullbackEntry,
      breakoutEntry,
      entryTrigger: actionable
        ? "回踩 10 日均线企稳后低吸，或放量突破前高后跟随。"
        : "没有出现可执行右侧信号前，不抢反弹。"
    },
    risk: {
      atr: round(atrValue),
      stopLoss,
      invalidation: priceLevels.invalidation,
      riskPerShare: round(riskPerShare),
      rewardMultiple,
      isActionable: actionable,
      discipline: actionable
        ? `若跌破 ${formatPrice(stopLoss)} 且量能未修复，执行止损，不做主观扛单。`
        : "趋势尚未修复，先观察，等均线与动能重新同向。"
    },
    targets: {
      firstTarget,
      secondTarget,
      sellPlan: actionable
        ? `第一目标 ${formatPrice(firstTarget)} 先落一部分利润，第二目标 ${formatPrice(secondTarget)} 再看趋势延续。`
        : "当前不设主动进攻型止盈，先等趋势恢复后再谈利润目标。"
    },
    levels: {
      support: priceLevels.support,
      resistance: priceLevels.resistance,
      invalidation: priceLevels.invalidation
    },
    actionPlan,
    executionSummary
  };
}

export { percent };
