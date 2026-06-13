export function round(value, digits = 2) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : 0;
}

export function last(values, fallback = 0) {
  return values.length ? values[values.length - 1] : fallback;
}

export function sma(values, period) {
  return values.map((_, index) => {
    if (index + 1 < period) {
      return null;
    }

    const window = values.slice(index + 1 - period, index + 1);
    return round(window.reduce((sum, value) => sum + value, 0) / period, 4);
  }).filter((value) => value != null);
}

export function ema(values, period) {
  if (!values.length) {
    return [];
  }

  const multiplier = 2 / (period + 1);
  let current = values[0];

  return values.map((value, index) => {
    if (index === 0) {
      return round(current, 4);
    }

    current = (value - current) * multiplier + current;
    return round(current, 4);
  });
}

export function rsi(values, period = 14) {
  if (values.length <= period) {
    return [];
  }

  const results = [];
  let gains = 0;
  let losses = 0;

  for (let index = 1; index <= period; index += 1) {
    const change = values[index] - values[index - 1];
    if (change >= 0) {
      gains += change;
    } else {
      losses -= change;
    }
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;
  results.push(avgLoss === 0 ? 100 : round(100 - (100 / (1 + avgGain / avgLoss)), 4));

  for (let index = period + 1; index < values.length; index += 1) {
    const change = values[index] - values[index - 1];
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    avgGain = ((avgGain * (period - 1)) + gain) / period;
    avgLoss = ((avgLoss * (period - 1)) + loss) / period;
    results.push(avgLoss === 0 ? 100 : round(100 - (100 / (1 + avgGain / avgLoss)), 4));
  }

  return results;
}

export function atr(candles, period = 14) {
  if (candles.length <= period) {
    return [];
  }

  const trueRanges = candles.map((candle, index) => {
    if (index === 0) {
      return candle.high - candle.low;
    }

    const previousClose = candles[index - 1].close;
    return Math.max(
      candle.high - candle.low,
      Math.abs(candle.high - previousClose),
      Math.abs(candle.low - previousClose)
    );
  });

  return sma(trueRanges, period);
}

export function macd(values, fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
  const fast = ema(values, fastPeriod);
  const slow = ema(values, slowPeriod);
  const macdLine = values.map((_, index) => round(fast[index] - slow[index], 4));
  const signal = ema(macdLine, signalPeriod);

  return macdLine.map((value, index) => ({
    MACD: value,
    signal: signal[index] ?? 0,
    histogram: round(value - (signal[index] ?? 0), 4)
  }));
}

export function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}
