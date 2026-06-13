import {
  atr,
  average,
  ema,
  last,
  macd,
  round,
  rsi
} from "./indicators.js";

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function safeVolumeRatio(lastVolume, avgVolume) {
  if (!Number.isFinite(avgVolume) || avgVolume <= 0) {
    return lastVolume > 0 ? 1 : 0;
  }

  return lastVolume / avgVolume;
}

function deriveTrendState(close, ema10, ema20, rsiValue, histogram) {
  if (close > ema10 && ema10 > ema20 && rsiValue >= 55 && histogram >= -0.02) {
    return "多头趋势";
  }

  if (close >= ema20 && rsiValue >= 48) {
    return "震荡偏强";
  }

  return "观望";
}

function findRecentLevels(candles, close, ema10Value, ema20Value, atrValue, firstTarget) {
  const recent20 = candles.slice(-20);
  const lows = recent20.map((item) => item.low);
  const highs = recent20.map((item) => item.high);
  const supportOne = round(Math.min(close, Math.max(ema10Value, close - atrValue * 0.35)));
  const supportTwo = round(Math.min(ema20Value, Math.min(...lows)));
  const resistanceOne = round(Math.max(close + atrValue * 0.25, Math.max(...highs)));
  const resistanceTwo = round(Math.max(firstTarget, resistanceOne + atrValue));

  return {
    support: [
      { label: "第一支撑", price: supportOne },
      { label: "第二支撑", price: supportTwo }
    ],
    resistance: [
      { label: "第一压力", price: resistanceOne },
      { label: "第二压力", price: resistanceTwo }
    ],
    invalidation: round(Math.min(supportTwo, close - atrValue * 1.5))
  };
}

function scoreSetup({ trendState, rsiValue, histogram, volumeRatio, rewardMultiple, actionable }) {
  let score = trendState === "多头趋势" ? 76 : trendState === "震荡偏强" ? 63 : 42;

  if (rsiValue >= 55 && rsiValue <= 70) {
    score += 8;
  } else if (rsiValue < 45) {
    score -= 7;
  }

  score += histogram >= 0 ? 6 : -4;
  score += volumeRatio >= 1.05 ? 5 : -2;
  score += rewardMultiple >= 1.8 ? 4 : -4;
  score += actionable ? 4 : -8;

  return round(clamp(score, 0, 100), 1);
}

export function buildTechnicalTradePlan(stock) {
  const candles = stock.candles ?? [];
  if (candles.length < 35) {
    throw new Error("buildTechnicalTradePlan requires at least 35 candles");
  }

  const closes = candles.map((item) => item.close);
  const volumes = candles.map((item) => item.volume);
  const close = last(closes);
  const ema10Value = last(ema(closes, 10), close);
  const ema20Value = last(ema(closes, 20), close);
  const rsiValue = last(rsi(closes, 14), 50);
  const atrValue = last(atr(candles, 14), Math.max(close * 0.02, 0.1));
  const macdValue = last(macd(closes), { MACD: 0, signal: 0, histogram: 0 });
  const avgVolume = average(volumes.slice(-10));
  const lastVolume = last(volumes, avgVolume);
  const volumeRatio = safeVolumeRatio(lastVolume, avgVolume);
  const trendState = deriveTrendState(close, ema10Value, ema20Value, rsiValue, macdValue.histogram);
  const actionable = trendState !== "观望";
  const primaryEntry = round(Math.min(close, Math.max(ema10Value, close - atrValue * 0.35)));
  const breakoutEntry = round(close + atrValue * 0.25);
  const stopLoss = round(Math.min(ema20Value, primaryEntry - atrValue * 1.2));
  const riskPerShare = Math.max(primaryEntry - stopLoss, atrValue * 0.8);
  const firstTarget = round(primaryEntry + riskPerShare * 1.8);
  const secondTarget = round(primaryEntry + riskPerShare * 3);
  const rewardMultiple = round((firstTarget - primaryEntry) / Math.max(riskPerShare, 0.01), 2);
  const levels = findRecentLevels(candles, close, ema10Value, ema20Value, atrValue, firstTarget);
  const technicalScore = scoreSetup({
    trendState,
    rsiValue,
    histogram: macdValue.histogram,
    volumeRatio,
    rewardMultiple,
    actionable
  });

  const actionLabel = !actionable
    ? "等待修复"
    : close >= levels.resistance[0].price * 0.99 && volumeRatio >= 1.05
      ? "可突破跟随"
      : close <= levels.support[0].price * 1.01
        ? "可低吸"
        : "区间观察";

  return {
    name: stock.name,
    sector: stock.sector,
    latestClose: round(close),
    technicalScore,
    technicalLabel: technicalScore >= 78 ? "B+ 级 setup" : technicalScore >= 60 ? "B 级观察" : "观望候选",
    trend: {
      state: trendState,
      ema10: round(ema10Value),
      ema20: round(ema20Value),
      rsi: round(rsiValue),
      macd: round(macdValue.MACD, 3),
      histogram: round(macdValue.histogram, 3),
      volumeRatio: round(volumeRatio, 2)
    },
    buyPlan: {
      primaryEntry,
      breakoutEntry,
      entryTrigger: actionable ? "回踩企稳或放量突破后纸面确认。" : "趋势修复前只观察。"
    },
    risk: {
      atr: round(atrValue),
      stopLoss,
      invalidation: levels.invalidation,
      riskPerShare: round(riskPerShare),
      rewardMultiple,
      isActionable: actionable
    },
    targets: {
      firstTarget,
      secondTarget
    },
    levels,
    actionPlan: {
      actionLabel,
      nextSteps: actionable
        ? ["先生成纸面订单预览。", "确认 QMT 连接和风控开关后再考虑实盘。"]
        : ["等待均线和动能重新同向。", "实盘开关保持关闭。"]
    },
    executionSummary: actionable
      ? `纸面买点 ${primaryEntry}，止损 ${stopLoss}，第一目标 ${firstTarget}。`
      : "当前仅观察，不生成实盘委托。"
  };
}
