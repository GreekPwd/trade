function buildCandles(startPrice, slope, volumeBase, volumeSlope, noise = 0.12) {
  return Array.from({ length: 70 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 2, 1 + index));
    const base = startPrice + index * slope;
    const bias = index % 5 === 0 ? noise : index % 3 === 0 ? -noise * 0.6 : noise * 0.35;
    const close = Number((base + bias).toFixed(2));
    const open = Number((close - slope * 0.4).toFixed(2));
    const high = Number((Math.max(open, close) + 0.46 + index * 0.006).toFixed(2));
    const low = Number((Math.min(open, close) - 0.38 - index * 0.004).toFixed(2));
    const volume = Math.round(volumeBase + index * volumeSlope + (index % 2 === 0 ? 18000 : -9000));

    return {
      time: date.toISOString().slice(0, 10),
      open,
      high,
      low,
      close,
      volume
    };
  });
}

export const watchlist = [
  {
    symbol: "002463",
    name: "沪电股份",
    sector: "算力 PCB",
    exchange: "SZ"
  },
  {
    symbol: "600519",
    name: "贵州茅台",
    sector: "白酒龙头",
    exchange: "SH"
  },
  {
    symbol: "300750",
    name: "宁德时代",
    sector: "新能源",
    exchange: "SZ"
  }
];

export const sampleCandles = {
  "002463": buildCandles(84.2, 0.36, 620000, 7200, 0.22),
  "600519": buildCandles(1368, 0.95, 36000, 220, 1.7),
  "300750": buildCandles(388, 0.72, 240000, 2600, 0.9)
};
