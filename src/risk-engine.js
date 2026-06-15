function toNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function rule(name, passed, message, details = {}) {
  return {
    name,
    passed,
    message,
    details
  };
}

function normalizeSymbol(value) {
  return String(value || "").trim().toUpperCase();
}

function normalizeOrder(order = {}) {
  const price = toNumber(order.price);
  const quantity = toNumber(order.quantity);
  const amount = toNumber(order.amount, price * quantity);

  return {
    symbol: String(order.symbol || order.code || ""),
    side: String(order.side || "").toLowerCase(),
    price,
    quantity,
    amount
  };
}

function normalizePolicy(control = {}, context = {}) {
  return {
    maxPositions: Infinity,
    maxPositionPercent: 1,
    maxSectorPercent: 1,
    symbolBlacklist: [],
    eventKeywords: [],
    blockSt: true,
    ...(control.riskPolicy || {}),
    ...(context.riskPolicy || {})
  };
}

function positionSymbol(position = {}) {
  return normalizeSymbol(position.symbol || position.code || position.stockCode);
}

function positionMarketValue(position = {}) {
  return toNumber(
    position.marketValue,
    toNumber(position.amount, toNumber(position.volume) * toNumber(position.price || position.lastPrice))
  );
}

function positionSector(position = {}) {
  return String(position.sector || position.industry || position.market || "").trim();
}

function isNewBuy(currentOrder, positions = []) {
  if (currentOrder.side !== "buy") {
    return false;
  }

  const symbol = normalizeSymbol(currentOrder.symbol);
  return symbol && !positions.some((position) => positionSymbol(position) === symbol);
}

function containsRiskKeyword(text, keywords = []) {
  const safeText = String(text || "");
  return (Array.isArray(keywords) ? keywords : []).some((keyword) =>
    keyword && safeText.includes(String(keyword))
  );
}

function failedDecision(failedRules) {
  if (failedRules.some((item) =>
    item.name === "trading_status" ||
    item.name === "force_clear_all" ||
    item.name === "daily_loss"
  )) {
    return "halt";
  }

  return "reject";
}

export function approveRiskOrder({ state = {}, order = {}, context = {} } = {}) {
  const currentOrder = normalizeOrder(order);
  const capital = Math.max(0, toNumber(context.capital, state.capital));
  const control = state.control || {};
  const policy = normalizePolicy(control, context);
  const positions = Array.isArray(state.positions) ? state.positions : [];
  const stock = context.stock || {};
  const symbol = normalizeSymbol(currentOrder.symbol);
  const stockName = String(stock.name || order.name || "");
  const stockSector = String(stock.sector || order.sector || "").trim();
  const maxSingleOrderPercent = Math.max(0, toNumber(context.maxSingleOrderPercent, 0.2));
  const maxSingleOrderAmount = toNumber(
    context.maxSingleOrderAmount,
    capital * maxSingleOrderPercent
  );
  const todayPnlPercent = toNumber(state.todayPnlPercent);
  const maxDailyLoss = toNumber(control.maxDailyLoss, -0.02);
  const stopLossPrice = toNumber(context.stopLossPrice);
  const entryPrice = toNumber(context.entryPrice, currentOrder.price);
  const atr = toNumber(context.atr);
  const currentPosition = positions.find((position) => positionSymbol(position) === symbol);
  const currentPositionValue = currentPosition ? positionMarketValue(currentPosition) : 0;
  const sameSectorValue = positions
    .filter((position) => stockSector && positionSector(position) === stockSector)
    .reduce((sum, position) => sum + positionMarketValue(position), 0);
  const resultingPositionValue = currentPositionValue + (currentOrder.side === "buy" ? currentOrder.amount : 0);
  const resultingSectorValue = sameSectorValue + (currentOrder.side === "buy" ? currentOrder.amount : 0);
  const blacklist = new Set((Array.isArray(policy.symbolBlacklist) ? policy.symbolBlacklist : []).map(normalizeSymbol));
  const hasStRisk = /(^|\s|\*)ST|退/.test(stockName.toUpperCase()) || stockName.includes("*");
  const eventText = [
    context.eventText,
    context.news,
    ...(Array.isArray(context.events) ? context.events : [])
  ].filter(Boolean).join("\n");

  const rules = [
    rule(
      "trading_status",
      state.tradingStatus !== "HALTED",
      "system trading status allows orders",
      { tradingStatus: state.tradingStatus || "RUNNING" }
    ),
    rule(
      "pause_buying",
      !(control.pauseBuying && currentOrder.side === "buy"),
      "CEO control has not paused new buy orders",
      { pauseBuying: Boolean(control.pauseBuying), side: currentOrder.side }
    ),
    rule(
      "force_clear_all",
      !(control.forceClearAll && currentOrder.side === "buy"),
      "CEO force-clear mode blocks new buy orders",
      { forceClearAll: Boolean(control.forceClearAll), side: currentOrder.side }
    ),
    rule(
      "single_order_cap",
      currentOrder.amount > 0 && currentOrder.amount <= maxSingleOrderAmount,
      "single order amount stays within risk cap",
      { amount: currentOrder.amount, maxSingleOrderAmount }
    ),
    rule(
      "daily_loss",
      todayPnlPercent > maxDailyLoss,
      "daily loss has not breached the halt threshold",
      { todayPnlPercent, maxDailyLoss }
    ),
    rule(
      "symbol_blacklist",
      !(currentOrder.side === "buy" && blacklist.has(symbol)),
      "symbol is not in the Kris blacklist",
      { symbol: currentOrder.symbol, blacklist: [...blacklist] }
    ),
    rule(
      "st_blacklist",
      !(currentOrder.side === "buy" && policy.blockSt !== false && hasStRisk),
      "ST or delisting-risk names are blocked for new buys",
      { name: stockName, blockSt: policy.blockSt !== false }
    )
  ];

  if (currentOrder.side === "buy" && Number.isFinite(toNumber(policy.maxPositions, Infinity))) {
    const maxPositions = Math.max(0, toNumber(policy.maxPositions, Infinity));
    const openPositions = positions.filter((position) => positionMarketValue(position) > 0);
    rules.push(
      rule(
        "max_positions",
        !isNewBuy(currentOrder, openPositions) || openPositions.length < maxPositions,
        "portfolio position count stays below the live limit",
        { currentPositions: openPositions.length, maxPositions }
      )
    );
  }

  if (currentOrder.side === "buy" && capital > 0 && toNumber(policy.maxPositionPercent, 1) < 1) {
    const maxPositionValue = capital * Math.max(0, toNumber(policy.maxPositionPercent, 1));
    rules.push(
      rule(
        "single_position_exposure",
        resultingPositionValue <= maxPositionValue,
        "single symbol exposure stays inside the position cap",
        { resultingPositionValue, maxPositionValue, currentPositionValue }
      )
    );
  }

  if (currentOrder.side === "buy" && capital > 0 && stockSector && toNumber(policy.maxSectorPercent, 1) < 1) {
    const maxSectorValue = capital * Math.max(0, toNumber(policy.maxSectorPercent, 1));
    rules.push(
      rule(
        "sector_exposure",
        resultingSectorValue <= maxSectorValue,
        "sector exposure stays inside the concentration cap",
        { sector: stockSector, resultingSectorValue, maxSectorValue, sameSectorValue }
      )
    );
  }

  if (currentOrder.side === "buy" && Array.isArray(policy.eventKeywords) && policy.eventKeywords.length) {
    rules.push(
      rule(
        "event_risk",
        !containsRiskKeyword(eventText, policy.eventKeywords),
        "recent event text does not contain blocked risk keywords",
        { eventKeywords: policy.eventKeywords }
      )
    );
  }

  if (currentOrder.side === "buy" && stopLossPrice > 0 && entryPrice > 0) {
    const stopDistance = (entryPrice - stopLossPrice) / entryPrice;
    rules.push(
      rule(
        "stop_loss_distance",
        stopDistance > 0 && stopDistance <= toNumber(context.maxStopDistance, 0.12),
        "stop loss is below entry and not excessively wide",
        { stopDistance }
      )
    );
  }

  if (currentOrder.side === "buy" && atr > 0 && entryPrice > 0 && stopLossPrice > 0) {
    const atrMultiple = (entryPrice - stopLossPrice) / atr;
    rules.push(
      rule(
        "atr_sanity",
        atrMultiple >= 1 && atrMultiple <= 4,
        "planned stop distance is inside the ATR sanity band",
        { atrMultiple }
      )
    );
  }

  const failedRules = rules.filter((item) => !item.passed);
  const decision = failedRules.length ? failedDecision(failedRules) : "approve";

  return {
    decision,
    order: currentOrder,
    rules,
    failedRules,
    dryRun: control.dryRun !== false,
    reason: failedRules.length
      ? failedRules.map((item) => item.message).join("; ")
      : "all risk rules passed"
  };
}
