export const ANALYSIS_POOL_SOURCES = {
  watchlist: "观察池",
  screener: "筛选池",
  qmt: "持仓",
  candidates: "候选池",
  combined: "全部"
};

function normalizeRecord(record = {}) {
  const analysis = record.analysis || record.technicalPlan || null;
  const score = Number(analysis?.technicalScore ?? record.technicalScore ?? 0);

  return {
    symbol: record.symbol || "",
    name: record.name || record.symbol || "未知",
    sector: record.market || record.sector || "A股",
    source: record.source || "unknown",
    score,
    trendState: analysis?.trend?.state || record.technicalLabel || record.trendState || "待分析",
    actionLabel: analysis?.actionPlan?.actionLabel || record.actionLabel || "待确认",
    latestClose: Number(record.latestClose ?? analysis?.latestClose ?? record.price ?? 0),
    asOfDate: record.asOfDate || record.candles?.at(-1)?.time || "",
    candles: record.candles || [],
    analysis,
    position: record.position || null
  };
}

export function dedupeStockRecords(records = []) {
  const map = new Map();

  for (const item of records) {
    const key = String(item.symbol || item.name || "").trim().toUpperCase();

    if (!key) {
      continue;
    }

    map.set(key, {
      ...map.get(key),
      ...item,
      source: map.has(key) ? `${map.get(key).source}+${item.source}` : item.source
    });
  }

  return [...map.values()];
}

export function screenerRecord(item, source = "screener") {
  return normalizeRecord({
    ...item,
    source,
    analysis: item.analysis,
    technicalScore: item.analysis?.technicalScore ?? item.technicalScore
  });
}

export function researchRecord(item, source = "watchlist") {
  return normalizeRecord({
    ...item,
    source
  });
}

export function qmtRecord(position, researchStock, source = "qmt") {
  const base = researchStock || {
    symbol: position.symbol,
    name: position.name,
    candles: [],
    analysis: null
  };

  return normalizeRecord({
    ...base,
    source,
    position: {
      volume: position.volume,
      avgPrice: position.avgPrice,
      floatProfit: position.floatProfit,
      floatProfitPercent: position.floatProfitPercent
    }
  });
}

export function candidateRecord(item, source = "candidates") {
  return normalizeRecord({
    symbol: item.symbol,
    name: item.name,
    market: item.market || item.sector,
    latestClose: item.price,
    candles: item.candles,
    asOfDate: item.asOfDate,
    analysis: item.technicalPlan,
    source
  });
}

export function collectAnalysisPool({
  researchStocks = [],
  marketScreenerStocks = [],
  qmtPositions = [],
  candidateRecords = [],
  source = "combined"
} = {}) {
  const pools = {
    watchlist: researchStocks.map((item) => researchRecord(item, "watchlist")),
    screener: marketScreenerStocks.map((item) => screenerRecord(item, "screener")),
    qmt: qmtPositions.map((position) => {
      const stock = researchStocks.find((item) => item.symbol === position.symbol);
      return qmtRecord(position, stock, "qmt");
    }),
    candidates: candidateRecords.map((item) => candidateRecord(item, "candidates"))
  };

  if (source !== "combined" && pools[source]) {
    return dedupeStockRecords(pools[source]).map(normalizeRecord);
  }

  return dedupeStockRecords([
    ...pools.watchlist,
    ...pools.screener,
    ...pools.qmt,
    ...pools.candidates
  ]).map(normalizeRecord);
}

function bucketForScore(score) {
  if (score >= 80) {
    return "strong";
  }

  if (score >= 65) {
    return "watch";
  }

  return "weak";
}

export function buildPortfolioAnalysisSummary(records = []) {
  const items = records
    .map(normalizeRecord)
    .filter((item) => item.symbol || item.name)
    .sort((left, right) => right.score - left.score || left.name.localeCompare(right.name, "zh-CN"));

  const analyzed = items.filter((item) => item.analysis && item.score > 0);
  const buckets = {
    strong: analyzed.filter((item) => bucketForScore(item.score) === "strong"),
    watch: analyzed.filter((item) => bucketForScore(item.score) === "watch"),
    weak: analyzed.filter((item) => bucketForScore(item.score) === "weak"),
    pending: items.filter((item) => !item.analysis || item.score <= 0)
  };
  const avgScore = analyzed.length
    ? analyzed.reduce((sum, item) => sum + item.score, 0) / analyzed.length
    : 0;
  const urgent = analyzed.filter((item) =>
    item.actionLabel === "等待修复"
    || item.actionLabel === "减仓观察"
    || item.trendState === "观望"
    || (item.position && Number(item.position.floatProfitPercent || 0) < -5)
  );

  const headline = analyzed.length
    ? `共 ${items.length} 只，已分析 ${analyzed.length} 只，均分 ${avgScore.toFixed(1)}；强势 ${buckets.strong.length} / 观察 ${buckets.watch.length} / 偏弱 ${buckets.weak.length}${urgent.length ? `，优先处理 ${urgent.length} 只` : ""}。`
    : `共 ${items.length} 只，尚未完成批量分析。`;

  return {
    total: items.length,
    analyzedCount: analyzed.length,
    avgScore,
    buckets,
    urgent,
    items,
    headline,
    actions: [
      urgent.length ? `优先：${urgent.slice(0, 5).map((item) => item.name).join("、")}` : "暂无紧急动作。",
      buckets.strong.length ? `可跟踪：${buckets.strong.slice(0, 5).map((item) => item.name).join("、")}` : "暂无强势标的。",
      buckets.pending.length ? `待补分析：${buckets.pending.slice(0, 5).map((item) => item.name).join("、")}` : "分析覆盖完整。"
    ]
  };
}

export function renderPortfolioSummaryRows(summary) {
  return summary.items.map((item) => {
    const positionMeta = item.position
      ? ` / 持仓 ${item.position.volume} 股 / 浮盈 ${Number(item.position.floatProfitPercent || 0).toFixed(2)}%`
      : "";

    return `
      <button class="portfolio-row" type="button" data-portfolio-symbol="${item.symbol}">
        <span class="portfolio-name">
          <strong>${item.name}</strong>
          <small>${item.symbol} / ${item.source}${positionMeta}</small>
        </span>
        <span class="portfolio-score">${item.score > 0 ? item.score.toFixed(1) : "--"}</span>
        <span class="portfolio-state">${item.trendState}</span>
        <span class="portfolio-action">${item.actionLabel}</span>
      </button>
    `;
  }).join("");
}
