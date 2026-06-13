import {
  atr,
  ema,
  macd,
  rsi
} from "technicalindicators";
import { buildTechnicalTradePlanFromIndicators } from "./analysis-core.js";

function last(values, fallback = 0) {
  return values.length ? values[values.length - 1] : fallback;
}

export function buildTechnicalTradePlan(stock) {
  const candles = stock.candles ?? [];
  const closes = candles.map((item) => item.close);
  const highs = candles.map((item) => item.high);
  const lows = candles.map((item) => item.low);
  const volumes = candles.map((item) => item.volume);

  if (candles.length < 35) {
    throw new Error("buildTechnicalTradePlan requires at least 35 candles");
  }

  const ema10Series = ema({ period: 10, values: closes });
  const ema20Series = ema({ period: 20, values: closes });
  const rsiSeries = rsi({ period: 14, values: closes });
  const atrSeries = atr({ period: 14, high: highs, low: lows, close: closes });
  const macdSeries = macd({
    values: closes,
    fastPeriod: 12,
    slowPeriod: 26,
    signalPeriod: 9,
    SimpleMAOscillator: false,
    SimpleMASignal: false
  });

  const volumeWindow = volumes.slice(-10);
  const avgVolume = volumeWindow.reduce((sum, value) => sum + value, 0) / volumeWindow.length;

  return buildTechnicalTradePlanFromIndicators(stock, {
    close: last(closes),
    ema10Value: last(ema10Series, last(closes)),
    ema20Value: last(ema20Series, last(closes)),
    rsiValue: last(rsiSeries, 50),
    atrValue: last(atrSeries, Math.max(last(closes) * 0.02, 0.1)),
    macdValue: last(macdSeries, { MACD: 0, signal: 0, histogram: 0 }),
    avgVolume,
    lastVolume: last(volumes, avgVolume),
    candles
  });
}
