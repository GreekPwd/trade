function toNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function round(value, digits = 3) {
  return Number(toNumber(value).toFixed(digits));
}

function normalizeCandles(candles = []) {
  return (Array.isArray(candles) ? candles : [])
    .map((item) => ({
      close: toNumber(item.close, NaN),
      high: toNumber(item.high, item.close),
      low: toNumber(item.low, item.close),
      open: toNumber(item.open, item.close),
      volume: toNumber(item.volume, 0)
    }))
    .filter((item) =>
      [item.close, item.high, item.low].every((value) => Number.isFinite(value) && value > 0)
    );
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
  return then > 0 ? now / then - 1 : 0;
}

function emaSeries(values, period) {
  const alpha = 2 / (period + 1);
  const result = [];
  let current = values[0];

  for (const value of values) {
    current = alpha * value + (1 - alpha) * current;
    result.push(current);
  }

  return result;
}

function rollingMean(values, window) {
  return values.map((_, index) => {
    if (index + 1 < window) {
      return NaN;
    }

    return average(values.slice(index + 1 - window, index + 1));
  });
}

function computeRsi(closes, period = 14) {
  const result = [];

  for (let index = 0; index < closes.length; index += 1) {
    if (index < period) {
      result.push(NaN);
      continue;
    }

    let gain = 0;
    let loss = 0;

    for (let cursor = index - period + 1; cursor <= index; cursor += 1) {
      const delta = closes[cursor] - closes[cursor - 1];

      if (delta >= 0) {
        gain += delta;
      } else {
        loss -= delta;
      }
    }

    const rs = loss === 0 ? 100 : gain / loss;
    result.push(100 - 100 / (1 + rs));
  }

  return result;
}

function buildMetrics(stock = {}) {
  const candles = normalizeCandles(stock.candles);
  const closes = candles.map((item) => item.close);
  const highs = candles.map((item) => item.high);
  const lows = candles.map((item) => item.low);
  const volumes = candles.map((item) => item.volume);
  const latestClose = closes.at(-1) || 0;
  const recentVolume = average(volumes.slice(-5));
  const longVolume = average(volumes.slice(-40));

  return {
    candles,
    closes,
    highs,
    lows,
    volumes,
    latestClose,
    prevClose: closes.at(-2) || latestClose,
    ma20: average(closes.slice(-20)),
    ma60: average(closes.slice(-60)),
    momentum20: pctChange(closes, 20),
    momentum60: pctChange(closes, 60),
    volumeRatio: longVolume > 0 ? recentVolume / longVolume : 0,
    high20: Math.max(...highs.slice(-21, -1)),
    low10: Math.min(...lows.slice(-11, -1)),
    rangeMean: average(closes.slice(-40)),
    rangeStd: stddev(closes.slice(-40))
  };
}

function signal(strategy, side, reason, score, metadata = {}) {
  return {
    strategy,
    side,
    reason,
    score: round(score),
    metadata
  };
}

function macdCrossFromClose(closes, strategyName, barDesc) {
  if (closes.length < 30) {
    return signal(strategyName, "hold", `${barDesc} K 线不足 30 根`, 0.2);
  }

  const ema12 = emaSeries(closes, 12);
  const ema26 = emaSeries(closes, 26);
  const dif = ema12.map((value, index) => value - ema26[index]);
  const dea = emaSeries(dif, 9);
  const prev = dif.at(-2) - dea.at(-2);
  const curr = dif.at(-1) - dea.at(-1);

  if (prev <= 0 && curr > 0) {
    return signal(strategyName, "buy", `[${barDesc}] 金叉 12/26/9 DIF-DEA=${curr.toFixed(4)}`, 0.72);
  }

  if (prev >= 0 && curr < 0) {
    return signal(strategyName, "sell", `[${barDesc}] 死叉 12/26/9 DIF-DEA=${curr.toFixed(4)}`, 0.68);
  }

  return signal(strategyName, "hold", `[${barDesc}] 无交叉`, 0.5);
}

function evaluateMultiFactor(metrics) {
  const closes = metrics.closes;

  if (closes.length < 30) {
    return signal("multi_factor_top", "hold", "日 K 线不足 30 根", 0.2);
  }

  const mom1m = closes.length >= 22 ? closes.at(-1) / closes.at(-22) - 1 : 0;
  const fMom = Math.max(-1, Math.min(1, mom1m / 0.15));
  const rsiSeries = computeRsi(closes, 14);
  const rsi = rsiSeries.at(-1) ?? 50;
  let fRsi;

  if (rsi > 70) {
    fRsi = -((rsi - 70) / 30);
  } else if (rsi < 30) {
    fRsi = (30 - rsi) / 30;
  } else {
    fRsi = (rsi - 50) / 50;
  }

  const ma20 = average(closes.slice(-20));
  const bias = ma20 > 0 ? (closes.at(-1) - ma20) / ma20 : 0;
  const fBias = Math.max(-1, Math.min(1, -bias / 0.1));
  const alpha = (fMom + fRsi + fBias) / 3;
  const reason = `MOM_1M=${(mom1m * 100).toFixed(2)}% RSI=${rsi.toFixed(1)} BIAS=${(bias * 100).toFixed(2)}% -> alpha=${alpha.toFixed(2)}`;

  if (alpha > 0.3) {
    return signal("multi_factor_top", "buy", reason, 0.5 + alpha / 2);
  }

  if (alpha < -0.3) {
    return signal("multi_factor_top", "sell", reason, 0.5 - alpha / 2);
  }

  return signal("multi_factor_top", "hold", reason, 0.45 + alpha / 4);
}

function evaluateDragonPicker(metrics, strategyName = "dragon_picker") {
  if (metrics.closes.length < 6) {
    return signal(strategyName, "hold", "日 K 不足 6 根", 0.2);
  }

  const prevClose = metrics.prevClose;
  const dayChange = prevClose > 0 ? metrics.latestClose / prevClose - 1 : 0;
  const avgVol5 = average(metrics.volumes.slice(-6, -1));
  const todayVol = metrics.volumes.at(-1) || 0;
  const volRatio = avgVol5 > 0 ? todayVol / avgVol5 : 0;
  const todayHigh = metrics.highs.at(-1) || metrics.latestClose;
  const drawdown = todayHigh > 0 ? metrics.latestClose / todayHigh - 1 : 0;

  if (dayChange < -0.03 || drawdown < -0.03) {
    return signal(
      strategyName,
      "sell",
      `日内 chg=${(dayChange * 100).toFixed(2)}% 回撤=${(drawdown * 100).toFixed(2)}%`,
      0.65
    );
  }

  let score = 0;

  if (dayChange > 0.09) {
    score += 0.5;
  } else {
    score += Math.min(Math.max(dayChange, 0) * 10, 1);
  }

  score += Math.min(volRatio / 3, 1.5);

  if (metrics.latestClose < 20) {
    score += 0.5;
  } else if (metrics.latestClose <= 30) {
    score += 0.2;
  }

  const reason = `日涨=${(dayChange * 100).toFixed(2)}% 量比=${volRatio.toFixed(2)} 价=${metrics.latestClose.toFixed(2)} 龙头分=${score.toFixed(2)}`;

  if (dayChange > 0.05 && volRatio > 2 && metrics.latestClose < 30 && score >= 1.5) {
    return signal(strategyName, "buy", reason, Math.min(0.95, 0.55 + score / 4));
  }

  return signal(strategyName, "hold", reason, Math.min(0.7, 0.35 + score / 5));
}

function evaluateMlProb(metrics) {
  if (metrics.closes.length < 120) {
    return signal("ml_prob", "hold", `日 K 不足 120 根 (当前 ${metrics.closes.length})`, 0.2);
  }

  const closes = metrics.closes;
  const mom20 = pctChange(closes, 20);
  const mom5 = pctChange(closes, 5);
  const rsi = computeRsi(closes, 14).at(-1) ?? 50;
  const bias = metrics.ma20 > 0 ? (metrics.latestClose - metrics.ma20) / metrics.ma20 : 0;
  const volScore = Math.min(1.5, metrics.volumeRatio);
  const raw = mom20 * 2.2 + mom5 * 1.4 + (rsi - 50) / 50 + bias * -1.2 + (volScore - 1) * 0.4;
  const probability = 1 / (1 + Math.exp(-raw * 3));
  const reason = `JS-ML prob=${(probability * 100).toFixed(2)}% mom20=${(mom20 * 100).toFixed(2)}% rsi=${rsi.toFixed(1)}`;

  if (probability > 0.6) {
    return signal("ml_prob", "buy", reason, probability);
  }

  if (probability < 0.4) {
    return signal("ml_prob", "sell", reason, 1 - probability);
  }

  return signal("ml_prob", "hold", reason, 0.5);
}

const STRATEGIES = [
  {
    name: "macd_1d",
    label: "MACD·日K线 (12/26/9·波段)",
    group: "technical",
    description: "基于日 K 收盘价的经典 MACD 12/26/9 金叉/死叉信号。",
    evaluate(stock) {
      const metrics = buildMetrics(stock);
      return macdCrossFromClose(metrics.closes, this.name, "日K");
    }
  },
  {
    name: "ma20_hold",
    label: "MA20 持股法 (日K 突破/跌破)",
    group: "technical",
    description: "日 K 收盘向上突破 MA20 买入, 向下跌破 MA20 卖出。",
    evaluate(stock) {
      const metrics = buildMetrics(stock);

      if (metrics.closes.length < 22) {
        return signal(this.name, "hold", "日 K 不足 22 根", 0.2);
      }

      const ma20Series = rollingMean(metrics.closes, 20);
      const prevClose = metrics.closes.at(-2);
      const currClose = metrics.closes.at(-1);
      const prevMa = ma20Series.at(-2);
      const currMa = ma20Series.at(-1);

      if (!Number.isFinite(prevMa) || !Number.isFinite(currMa) || currMa <= 0) {
        return signal(this.name, "hold", "MA20 不可用", 0.2);
      }

      if (prevClose <= prevMa && currClose > currMa) {
        return signal(this.name, "buy", `日K 收盘 ${prevClose.toFixed(2)}->${currClose.toFixed(2)} 突破 MA20`, 0.68);
      }

      if (prevClose >= prevMa && currClose < currMa) {
        return signal(this.name, "sell", `日K 收盘 ${prevClose.toFixed(2)}->${currClose.toFixed(2)} 跌破 MA20`, 0.66);
      }

      return signal(this.name, "hold", `收盘 ${currClose.toFixed(2)} MA20 ${currMa.toFixed(2)} 无穿越`, 0.48);
    }
  },
  {
    name: "dual_ma_1d",
    label: "双均线 日K (5/20 EMA)",
    group: "technical",
    description: "日 K 5EMA 上穿 20EMA 买入, 下穿卖出。",
    evaluate(stock) {
      const metrics = buildMetrics(stock);

      if (metrics.closes.length < 25) {
        return signal(this.name, "hold", "日 K 不足 25 根", 0.2);
      }

      const fast = emaSeries(metrics.closes, 5);
      const slow = emaSeries(metrics.closes, 20);
      const prevDiff = fast.at(-2) - slow.at(-2);
      const currDiff = fast.at(-1) - slow.at(-1);

      if (prevDiff <= 0 && currDiff > 0) {
        return signal(this.name, "buy", `5EMA 上穿 20EMA, diff=${currDiff.toFixed(3)}`, 0.7);
      }

      if (prevDiff >= 0 && currDiff < 0) {
        return signal(this.name, "sell", `5EMA 下穿 20EMA, diff=${currDiff.toFixed(3)}`, 0.68);
      }

      return signal(this.name, "hold", "均线未交叉", 0.5);
    }
  },
  {
    name: "rsi_reversal",
    label: "RSI 反转 (14·30/70 穿越)",
    group: "technical",
    description: "RSI 上穿 30 买入, 下穿 70 卖出。",
    evaluate(stock) {
      const metrics = buildMetrics(stock);
      const rsiSeries = computeRsi(metrics.closes, 14);

      if (rsiSeries.length < 2 || !Number.isFinite(rsiSeries.at(-1)) || !Number.isFinite(rsiSeries.at(-2))) {
        return signal(this.name, "hold", "RSI 序列不足", 0.2);
      }

      const prev = rsiSeries.at(-2);
      const curr = rsiSeries.at(-1);

      if (prev <= 30 && curr > 30) {
        return signal(this.name, "buy", `RSI 上穿 30: ${prev.toFixed(1)} -> ${curr.toFixed(1)}`, 0.66);
      }

      if (prev >= 70 && curr < 70) {
        return signal(this.name, "sell", `RSI 下穿 70: ${prev.toFixed(1)} -> ${curr.toFixed(1)}`, 0.64);
      }

      return signal(this.name, "hold", `RSI=${curr.toFixed(1)} 中性区`, 0.48);
    }
  },
  {
    name: "boll_revert",
    label: "布林带均值回归 (20·2σ)",
    group: "technical",
    description: "触下轨买、触上轨卖、跌破中轨止盈。",
    evaluate(stock) {
      const metrics = buildMetrics(stock);

      if (metrics.closes.length < 25) {
        return signal(this.name, "hold", "日 K 不足 25 根", 0.2);
      }

      const ma = rollingMean(metrics.closes, 20);
      const stdSeries = metrics.closes.map((_, index) => {
        if (index + 1 < 20) {
          return NaN;
        }

        return stddev(metrics.closes.slice(index + 1 - 20, index + 1));
      });
      const curr = metrics.closes.at(-1);
      const prev = metrics.closes.at(-2);
      const midCur = ma.at(-1);
      const midPrev = ma.at(-2);
      const upCur = midCur + 2 * stdSeries.at(-1);
      const loCur = midCur - 2 * stdSeries.at(-1);

      if (!Number.isFinite(midCur)) {
        return signal(this.name, "hold", "BOLL 序列不足", 0.2);
      }

      if (curr < loCur) {
        return signal(this.name, "buy", `收盘 ${curr.toFixed(2)} < 下轨 ${loCur.toFixed(2)}`, 0.65);
      }

      if (curr > upCur) {
        return signal(this.name, "sell", `收盘 ${curr.toFixed(2)} > 上轨 ${upCur.toFixed(2)}`, 0.65);
      }

      if (prev >= midPrev && curr < midCur) {
        return signal(this.name, "sell", `跌破中轨 ${midCur.toFixed(2)} 止盈`, 0.62);
      }

      return signal(this.name, "hold", `在 [${loCur.toFixed(2)}, ${upCur.toFixed(2)}] 之间`, 0.48);
    }
  },
  {
    name: "bias_revert",
    label: "乖离率均值回归 (BIAS·20)",
    group: "technical",
    description: "BIAS < -6% 买入, BIAS > 3% 卖出。",
    evaluate(stock) {
      const metrics = buildMetrics(stock);

      if (metrics.closes.length < 25 || metrics.ma20 <= 0) {
        return signal(this.name, "hold", "MA20 不可用", 0.2);
      }

      const bias = (metrics.latestClose - metrics.ma20) / metrics.ma20;
      const reason = `BIAS=${(bias * 100).toFixed(2)}% 收盘 ${metrics.latestClose.toFixed(2)}/MA20 ${metrics.ma20.toFixed(2)}`;

      if (bias < -0.06) {
        return signal(this.name, "buy", `超跌 ${reason}`, 0.64);
      }

      if (bias > 0.03) {
        return signal(this.name, "sell", `超涨 ${reason}`, 0.62);
      }

      return signal(this.name, "hold", reason, 0.48);
    }
  },
  {
    name: "multi_factor_top",
    label: "多因子轻量 (动量+RSI+乖离)",
    group: "quant",
    description: "MOM_1M + RSI_14 + BIAS_20 合成 alpha。",
    evaluate(stock) {
      return evaluateMultiFactor(buildMetrics(stock));
    }
  },
  {
    name: "dragon_picker",
    label: "龙头首板战法 (5 法则简化)",
    group: "momentum",
    description: "当日涨幅 + 量比 + 价位综合打分。",
    evaluate(stock) {
      return evaluateDragonPicker(buildMetrics(stock), this.name);
    }
  },
  {
    name: "dragon_momentum",
    label: "Dragon Momentum",
    group: "momentum",
    description: "Leader-stock momentum using trend, volume and relative strength proxies.",
    evaluate(stock) {
      return evaluateDragonPicker(buildMetrics(stock), this.name);
    }
  },
  {
    name: "turtle_donchian",
    label: "海龟唐奇安通道 (20入/10出)",
    group: "trend",
    description: "Donchian channel breakout with trend confirmation.",
    evaluate(stock) {
      const metrics = buildMetrics(stock);

      if (metrics.closes.length < 22) {
        return signal(this.name, "hold", "not enough candles for Donchian breakout", 0.2);
      }

      const entryHigh = Math.max(...metrics.highs.slice(-21, -1));
      const exitLow = Math.min(...metrics.lows.slice(-11, -1));

      if (metrics.latestClose > entryHigh) {
        return signal(this.name, "buy", `收盘 ${metrics.latestClose.toFixed(2)} 突破 20 日高 ${entryHigh.toFixed(2)}`, 0.74);
      }

      if (metrics.latestClose < exitLow) {
        return signal(this.name, "sell", `收盘 ${metrics.latestClose.toFixed(2)} 跌破 10 日低 ${exitLow.toFixed(2)}`, 0.68);
      }

      return signal(this.name, "hold", `在 [${exitLow.toFixed(2)}, ${entryHigh.toFixed(2)}] 之间`, 0.5);
    }
  },
  {
    name: "grid_classic",
    label: "经典网格 (60 日区间 8 格)",
    group: "technical",
    description: "过去 60 日 high/low 切 8 格, 底部 2 格买, 顶部 2 格卖。",
    evaluate(stock) {
      const metrics = buildMetrics(stock);

      if (metrics.closes.length < 60) {
        return signal(this.name, "hold", "日 K 不足 60 根", 0.2);
      }

      const high60 = Math.max(...metrics.highs.slice(-60));
      const low60 = Math.min(...metrics.lows.slice(-60));

      if (high60 <= low60) {
        return signal(this.name, "hold", "网格区间无效", 0.2);
      }

      const margin = (high60 - low60) * 0.02;
      const upper = high60 + margin;
      const lower = low60 - margin;
      const gridSize = (upper - lower) / 8;
      const gridIdx = Math.max(0, Math.min(7, Math.floor((metrics.latestClose - lower) / gridSize)));
      const reason = `区间[${lower.toFixed(2)},${upper.toFixed(2)}] 当前=${metrics.latestClose.toFixed(2)} 位于第 ${gridIdx + 1}/8 格`;

      if (metrics.latestClose < lower) {
        return signal(this.name, "sell", `跌破下界 ${lower.toFixed(2)} -> 止损 ${reason}`, 0.62);
      }

      if (metrics.latestClose > upper) {
        return signal(this.name, "sell", `涨破上界 ${upper.toFixed(2)} -> 止盈 ${reason}`, 0.62);
      }

      if (gridIdx <= 1) {
        return signal(this.name, "buy", `底部低吸 ${reason}`, 0.65);
      }

      if (gridIdx >= 6) {
        return signal(this.name, "sell", `顶部高抛 ${reason}`, 0.65);
      }

      return signal(this.name, "hold", reason, 0.48);
    }
  },
  {
    name: "ml_prob",
    label: "ML 概率因子 (JS 轻量版)",
    group: "ml",
    description: "多因子 logistic 概率信号, 替代 Python XGBoost 的浏览器可运行版本。",
    evaluate(stock) {
      return evaluateMlProb(buildMetrics(stock));
    }
  }
];

const STRATEGY_MAP = new Map(STRATEGIES.map((strategy) => [strategy.name, strategy]));

export function listStrategies() {
  return STRATEGIES.map(({ name, label, group, description }) => ({
    name,
    label,
    group,
    description
  }));
}

export function getStrategyGroups() {
  const groups = new Map();

  for (const strategy of STRATEGIES) {
    if (!groups.has(strategy.group)) {
      groups.set(strategy.group, {
        name: strategy.group,
        strategies: []
      });
    }

    groups.get(strategy.group).strategies.push(strategy.name);
  }

  return [...groups.values()];
}

export function evaluateStrategy(name, stock = {}) {
  const strategy = STRATEGY_MAP.get(name);

  if (!strategy) {
    const error = new Error(`Unknown strategy: ${name}`);
    error.code = "STRATEGY_NOT_FOUND";
    throw error;
  }

  const result = strategy.evaluate(stock);
  return {
    ...result,
    metadata: {
      group: strategy.group,
      label: strategy.label,
      symbol: String(stock.symbol || ""),
      name: String(stock.name || ""),
      sector: String(stock.sector || ""),
      ...(result.metadata || {})
    }
  };
}
