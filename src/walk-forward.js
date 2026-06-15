function toNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function round(value, digits = 4) {
  return Number(toNumber(value).toFixed(digits));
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

function sharpeFromReturns(returns, riskFree = 0.025) {
  if (!returns.length) {
    return 0;
  }

  const dailyRf = riskFree / 252;
  const excess = returns.map((value) => value - dailyRf);
  const mean = excess.reduce((sum, value) => sum + value, 0) / excess.length;
  const variance = excess.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(excess.length - 1, 1);
  const std = Math.sqrt(variance);

  if (std <= 0) {
    return 0;
  }

  return (mean / std) * Math.sqrt(252);
}

function totalReturn(returns) {
  return returns.reduce((product, value) => product * (1 + value), 1) - 1;
}

function ema(values, period) {
  const alpha = 2 / (period + 1);
  let current = values[0];

  for (let index = 1; index < values.length; index += 1) {
    current = alpha * values[index] + (1 - alpha) * current;
  }

  return current;
}

export function dualMaTrades(closes, params = {}) {
  const shortPeriod = toNumber(params.maShort, 5);
  const longPeriod = toNumber(params.maLong, 20);
  const trades = [];

  if (closes.length <= longPeriod + 1) {
    return trades;
  }

  let position = 0;
  let entryIndex = -1;

  for (let index = longPeriod; index < closes.length; index += 1) {
    const window = closes.slice(0, index + 1);
    const short = ema(window.slice(-shortPeriod * 3), shortPeriod);
    const long = ema(window.slice(-longPeriod * 3), longPeriod);
    const prevWindow = closes.slice(0, index);
    const prevShort = ema(prevWindow.slice(-shortPeriod * 3), shortPeriod);
    const prevLong = ema(prevWindow.slice(-longPeriod * 3), longPeriod);

    if (position === 0 && prevShort <= prevLong && short > long) {
      position = 1;
      entryIndex = index;
    } else if (position === 1 && prevShort >= prevLong && short < long) {
      trades.push({
        entryIndex,
        exitIndex: index,
        entryPrice: closes[entryIndex],
        exitPrice: closes[index]
      });
      position = 0;
      entryIndex = -1;
    }
  }

  if (position === 1 && entryIndex >= 0) {
    trades.push({
      entryIndex,
      exitIndex: closes.length - 1,
      entryPrice: closes[entryIndex],
      exitPrice: closes.at(-1)
    });
  }

  return trades;
}

function tradeReturns(trades, closes, riskFree = 0.025) {
  if (!trades.length) {
    return {
      sharpe: 0,
      totalReturn: 0
    };
  }

  const returns = trades.map((trade) => {
    const entry = toNumber(trade.entryPrice);
    const exit = toNumber(trade.exitPrice);
    return entry > 0 ? exit / entry - 1 : 0;
  });

  return {
    sharpe: sharpeFromReturns(returns, riskFree),
    totalReturn: totalReturn(returns)
  };
}

export function walkForwardAnalysis({
  candles = [],
  paramGrid = [{ maShort: 5, maLong: 20 }, { maShort: 8, maLong: 21 }, { maShort: 10, maLong: 30 }],
  trainWindow = 60,
  testWindow = 20,
  riskFree = 0.025
} = {}) {
  const closes = (Array.isArray(candles) ? candles : [])
    .map((item) => toNumber(item.close))
    .filter((value) => value > 0);

  if (closes.length < trainWindow + testWindow) {
    const error = new Error(`Not enough candles for walk-forward (${closes.length} < ${trainWindow + testWindow})`);
    error.code = "INSUFFICIENT_KLINES";
    throw error;
  }

  const windows = [];
  let cursor = 0;
  let windowId = 0;

  while (cursor + trainWindow + testWindow <= closes.length) {
    const trainCloses = closes.slice(cursor, cursor + trainWindow);
    const testCloses = closes.slice(cursor + trainWindow, cursor + trainWindow + testWindow);
    let bestParams = paramGrid[0];
    let bestScore = [-Infinity, -Infinity];
    let bestTrainSharpe = 0;
    let bestTrainReturn = 0;

    for (const params of paramGrid) {
      const trades = dualMaTrades(trainCloses, params);
      const metrics = tradeReturns(trades, trainCloses, riskFree);
      const score = [metrics.sharpe, metrics.totalReturn];

      if (score[0] > bestScore[0] || (score[0] === bestScore[0] && score[1] > bestScore[1])) {
        bestScore = score;
        bestParams = params;
        bestTrainSharpe = metrics.sharpe;
        bestTrainReturn = metrics.totalReturn;
      }
    }

    const oosTrades = dualMaTrades(testCloses, bestParams);
    const oosMetrics = tradeReturns(oosTrades, testCloses, riskFree);

    windows.push({
      windowId,
      trainStart: cursor,
      trainEnd: cursor + trainWindow - 1,
      testStart: cursor + trainWindow,
      testEnd: cursor + trainWindow + testWindow - 1,
      bestParams,
      trainSharpe: round(bestTrainSharpe),
      testSharpe: round(oosMetrics.sharpe),
      trainReturn: round(bestTrainReturn),
      testReturn: round(oosMetrics.totalReturn)
    });

    windowId += 1;
    cursor += testWindow;
  }

  const avgTrainSharpe = windows.reduce((sum, item) => sum + item.trainSharpe, 0) / windows.length;
  const avgTestSharpe = windows.reduce((sum, item) => sum + item.testSharpe, 0) / windows.length;
  const isOosRatio = avgTrainSharpe !== 0 ? avgTestSharpe / avgTrainSharpe : 0;
  const overfitScore = avgTrainSharpe !== 0 ? (avgTrainSharpe - avgTestSharpe) / avgTrainSharpe : 0;

  return {
    windows,
    avgTrainSharpe: round(avgTrainSharpe),
    avgTestSharpe: round(avgTestSharpe),
    isOosRatio: round(isOosRatio),
    overfitScore: round(overfitScore),
    verdict:
      overfitScore < 0.3 ? "无明显过拟合" : overfitScore < 0.7 ? "存在过拟合" : "严重过拟合"
  };
}
