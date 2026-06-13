export const marketInputs = {
  trend: 82,
  turnover: 76,
  northbound: 68,
  limitBreakout: 72,
  breadth: 74,
  policy: 63
};

export const styleProfiles = {
  trend: {
    label: "主线趋势",
    headline: "跟最强板块走，不抢弱反弹。",
    rhythm: "主线加速",
    conviction: 0.82,
    weights: {
      theme: 30,
      volumePrice: 25,
      earnings: 15,
      chips: 15,
      catalyst: 15
    }
  },
  rotation: {
    label: "高低切换",
    headline: "优先做扩散和新切口，缩短持股时间。",
    rhythm: "轮动博弈",
    conviction: 0.72,
    weights: {
      theme: 24,
      volumePrice: 22,
      earnings: 14,
      chips: 20,
      catalyst: 20
    }
  },
  defense: {
    label: "防守反击",
    headline: "先保回撤，再做确定性修复。",
    rhythm: "低频防守",
    conviction: 0.58,
    weights: {
      theme: 18,
      volumePrice: 16,
      earnings: 24,
      chips: 22,
      catalyst: 20
    }
  }
};

export const candidates = [
  {
    name: "沪电股份",
    sector: "算力主线",
    theme: 92,
    volumePrice: 89,
    earnings: 78,
    chips: 86,
    catalyst: 81,
    price: 32.6
  },
  {
    name: "中际旭创",
    sector: "光模块",
    theme: 90,
    volumePrice: 84,
    earnings: 88,
    chips: 82,
    catalyst: 79,
    price: 141.2
  },
  {
    name: "新易盛",
    sector: "液冷互联",
    theme: 88,
    volumePrice: 85,
    earnings: 84,
    chips: 80,
    catalyst: 77,
    price: 96.4
  },
  {
    name: "赛力斯",
    sector: "智能汽车",
    theme: 79,
    volumePrice: 74,
    earnings: 76,
    chips: 71,
    catalyst: 85,
    price: 91.5
  },
  {
    name: "万丰奥威",
    sector: "低空经济",
    theme: 82,
    volumePrice: 78,
    earnings: 62,
    chips: 73,
    catalyst: 88,
    price: 17.8
  }
];

export const playbooks = {
  "进攻": {
    title: "进攻剧本",
    rhythm: "主线加速",
    actions: [
      "开盘前只保留两条主线，不做分散试错。",
      "首板和趋势龙头优先看量价共振，不抢无量高开。",
      "盈利单以分批推仓为主，第一笔不超过计划仓位的 60%。"
    ],
    avoid: [
      "弱势题材跟风股",
      "分时急拉后的情绪化追高",
      "全天无量但靠消息刺激的脉冲"
    ]
  },
  "均衡": {
    title: "均衡剧本",
    rhythm: "轮动博弈",
    actions: [
      "优先做板块中最先转强的 1 到 2 只核心标的。",
      "仓位分三段，确认后再追加，不在午后重仓试错。",
      "预期差大于一致性，重视次日溢价而不是单日高潮。"
    ],
    avoid: [
      "单日高潮尾盘接力",
      "不在主线内却纯靠概念讲故事的票",
      "没有止损计划的左侧抄底"
    ]
  },
  "防守": {
    title: "防守剧本",
    rhythm: "低频防守",
    actions: [
      "只做最硬逻辑的修复，或者保持空仓观察。",
      "总仓位控制在计划资金的三成以内，单笔亏损必须可控。",
      "收盘后复盘强势方向，等待下一次进攻窗口。"
    ],
    avoid: [
      "情绪退潮期的连板接力",
      "缩量环境下的高位趋势追涨",
      "想靠频繁交易把亏损做回来"
    ]
  }
};

export const checklistItems = [
  "今天的市场状态已经判定完成",
  "候选股属于当前最强主线或修复方向",
  "止损位和减仓动作已提前写清楚",
  "首笔仓位低于计划上限",
  "本次交易不依赖临盘情绪解释"
];

function buildDateSequence(startMonth, startDay, index) {
  const date = new Date(Date.UTC(2026, startMonth, startDay + index));
  return date.toISOString().slice(0, 10);
}

function buildTrendCandles(startPrice, slope, volumeBase, volumeSlope, noise = 0.12) {
  return Array.from({ length: 40 }, (_, index) => {
    const base = startPrice + index * slope;
    const bias = index % 4 === 0 ? noise : index % 3 === 0 ? -noise * 0.5 : noise * 0.35;
    const close = Number((base + bias).toFixed(2));
    const open = Number((close - slope * 0.45).toFixed(2));
    const high = Number((Math.max(open, close) + 0.48 + index * 0.01).toFixed(2));
    const low = Number((Math.min(open, close) - 0.42 - index * 0.005).toFixed(2));
    const volume = Math.round(volumeBase + index * volumeSlope + (index % 2 === 0 ? 28000 : -12000));

    return {
      time: buildDateSequence(2, 1, index),
      open,
      high,
      low,
      close,
      volume
    };
  });
}

export const candleMap = {
  "沪电股份": buildTrendCandles(24.2, 0.42, 1020000, 24000, 0.16),
  "中际旭创": buildTrendCandles(118.4, 0.58, 860000, 16000, 0.22),
  "新易盛": buildTrendCandles(82.6, 0.41, 790000, 15000, 0.18),
  "赛力斯": buildTrendCandles(101.8, -0.24, 980000, -9000, 0.2),
  "万丰奥威": buildTrendCandles(16.4, 0.09, 1320000, -4000, 0.14)
};
