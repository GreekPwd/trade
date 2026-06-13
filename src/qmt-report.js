function signed(value, digits = 0) {
  const number = Number(value || 0);
  const sign = number > 0 ? "+" : "";
  return `${sign}${number.toFixed(digits)}`;
}

export function buildPositionReview(position) {
  const name = position.name || position.symbol;
  const advice = position.advice?.adviceLabel || "继续观察";
  const note = position.advice?.note || "暂无额外说明。";
  const profit = position.floatProfit == null ? "--" : `${signed(position.floatProfit, 0)} 元`;
  const profitPercent = position.profitPercent == null ? "--" : `${signed(position.profitPercent, 2)}%`;
  const actionLabel = position.analysis?.actionPlan?.actionLabel || "待分析";

  return `- ${name}(${position.symbol})｜${advice}｜浮盈 ${profit}｜收益率 ${profitPercent}｜技术动作 ${actionLabel}｜${note}`;
}

export function buildQmtReviewReport(positions) {
  const list = Array.isArray(positions) ? positions : [];

  if (!list.length) {
    return {
      summary: "暂无 QMT 持仓数据。",
      sections: [],
      text: "暂无 QMT 持仓数据。"
    };
  }

  const sorted = [...list].sort(
    (left, right) => (right.advice?.priorityScore || 0) - (left.advice?.priorityScore || 0)
  );
  const urgent = sorted.filter((item) => (item.advice?.priorityScore || 0) >= 80);
  const caution = sorted.filter((item) => {
    const score = item.advice?.priorityScore || 0;
    return score >= 50 && score < 80;
  });
  const stable = sorted.filter((item) => (item.advice?.priorityScore || 0) < 50);
  const totalFloatProfit = sorted.reduce((sum, item) => sum + Number(item.floatProfit || 0), 0);

  const sections = [
    {
      title: `优先处理 (${urgent.length})`,
      items: urgent.map(buildPositionReview)
    },
    {
      title: `保持警惕 (${caution.length})`,
      items: caution.map(buildPositionReview)
    },
    {
      title: `趋势相对稳定 (${stable.length})`,
      items: stable.map(buildPositionReview)
    }
  ];

  const summary = `持仓 ${sorted.length} 只，浮盈浮亏合计 ${signed(totalFloatProfit, 0)} 元；优先处理 ${urgent.length} 只，保持警惕 ${caution.length} 只，趋势相对稳定 ${stable.length} 只。`;
  const text = [
    "# QMT 持仓体检报告",
    "",
    summary,
    "",
    ...sections.flatMap((section) => [
      `## ${section.title}`,
      ...(section.items.length ? section.items : ["- 无"]),
      ""
    ])
  ].join("\n");

  return {
    summary,
    sections,
    text
  };
}
