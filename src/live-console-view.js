export function selectDefaultStrategy(strategies = []) {
  const items = Array.isArray(strategies) ? strategies : [];
  return items.find((item) => item.name === "dragon_picker")?.name
    || items.find((item) => item.name === "macd_1d")?.name
    || items[0]?.name
    || "";
}

function formatPercent(value) {
  const number = Number(value || 0);
  const sign = number > 0 ? "+" : "";
  return `${sign}${(number * 100).toFixed(2)}%`;
}

function lastItem(items) {
  return Array.isArray(items) && items.length ? items.at(-1) : null;
}

function decisionTone(decision) {
  if (decision === "approve") {
    return "approve";
  }

  if (decision === "halt") {
    return "halt";
  }

  return "reject";
}

export function buildLiveConsoleView({
  liveState = {},
  strategies = {},
  selectedStrategy = "",
  signal = null,
  risk = null
} = {}) {
  const control = liveState.control || {};
  const strategyItems = Array.isArray(strategies.items) ? strategies.items : [];
  const activeStrategy = selectedStrategy || selectDefaultStrategy(strategyItems);
  const event = lastItem(liveState.events);
  const order = lastItem(liveState.orders);

  return {
    statusLabel: liveState.tradingStatus || "UNKNOWN",
    capitalLabel: new Intl.NumberFormat("zh-CN").format(Number(liveState.capital || 0)),
    pnlLabel: formatPercent(liveState.todayPnlPercent),
    maxDailyLossLabel: formatPercent(control.maxDailyLoss),
    selectedStrategy: activeStrategy,
    strategyOptions: strategyItems.map((item) => ({
      name: item.name,
      label: item.label || item.name,
      group: item.group || ""
    })),
    controlBadges: [
      { key: "dryRun", label: "DRY RUN", active: control.dryRun !== false },
      { key: "pauseBuying", label: "PAUSE BUY", active: Boolean(control.pauseBuying) },
      { key: "forceClearAll", label: "CLEAR ALL", active: Boolean(control.forceClearAll) }
    ],
    signalBadge: signal?.side ? String(signal.side).toUpperCase() : "WAIT",
    signalReason: signal?.reason || "waiting for strategy evaluation",
    signalScore: Number.isFinite(Number(signal?.score)) ? Number(signal.score).toFixed(3) : "--",
    riskTone: risk ? decisionTone(risk.decision) : "pending",
    riskDecision: risk?.decision || "pending",
    riskReason: risk?.reason || "waiting for risk approval",
    failedRules: Array.isArray(risk?.failedRules) ? risk.failedRules.map((item) => item.name) : [],
    passedRuleCount: Array.isArray(risk?.rules) ? risk.rules.filter((item) => item.passed).length : 0,
    ruleCount: Array.isArray(risk?.rules) ? risk.rules.length : 0,
    lastEvent: event ? `${event.title || event.level}: ${event.message}` : "no live event",
    lastOrder: order ? `${order.symbol} ${order.side} ${order.status}` : "no live order"
  };
}
