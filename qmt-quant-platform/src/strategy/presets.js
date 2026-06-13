export const strategyPresets = [
  {
    id: "trend-follow",
    name: "趋势跟随",
    description: "EMA10 高于 EMA20、RSI 强势、MACD 动能不弱时生成纸面买入观察。",
    minScore: 78
  },
  {
    id: "pullback-entry",
    name: "回踩低吸",
    description: "趋势未破且价格靠近第一支撑时生成低吸观察。",
    minScore: 68
  },
  {
    id: "risk-off",
    name: "风控优先",
    description: "趋势转弱或跌破计划位时阻断买入，只允许减仓/观察。",
    minScore: 0
  }
];
