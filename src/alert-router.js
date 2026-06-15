const LEVELS = ["INFO", "WARN", "CRITICAL", "FATAL"];

function normalizeLevel(level = "INFO") {
  const safe = String(level || "INFO").toUpperCase();
  return LEVELS.includes(safe) ? safe : "INFO";
}

export function createAlertRouter(options = {}) {
  const now = options.now || (() => Date.now());
  const infoBufferMs = options.infoBufferMs ?? 30 * 60 * 1000;
  const events = [];
  const pendingInfo = [];

  function shouldDeliverImmediately(level) {
    return level !== "INFO";
  }

  function routeAlert({ level = "INFO", title = "", message = "", source = "" } = {}) {
    const normalizedLevel = normalizeLevel(level);
    const event = {
      level: normalizedLevel,
      title: String(title || ""),
      message: String(message || ""),
      source: String(source || ""),
      timestamp: new Date(now()).toISOString(),
      delivered: shouldDeliverImmediately(normalizedLevel)
    };

    events.push(event);

    if (event.delivered) {
      return {
        event,
        deliverNow: [event],
        buffered: []
      };
    }

    pendingInfo.push(event);
    return {
      event,
      deliverNow: [],
      buffered: [...pendingInfo]
    };
  }

  function flushInfoBuffer() {
    if (!pendingInfo.length) {
      return [];
    }

    const batch = [...pendingInfo];
    pendingInfo.length = 0;

    return [{
      level: "INFO",
      title: "INFO batch",
      message: batch.map((item) => `${item.title}: ${item.message}`).join("\n"),
      source: "alert-router",
      timestamp: new Date(now()).toISOString(),
      delivered: true,
      batchSize: batch.length
    }];
  }

  function mapRiskDecisionToAlert(risk = {}, signal = {}, stock = {}) {
    if (risk.decision === "halt") {
      return routeAlert({
        level: "CRITICAL",
        title: "Trading halted by Kris risk gate",
        message: `${stock.name || stock.symbol || "unknown"} ${signal.side || "hold"} blocked: ${risk.reason}`,
        source: "kris"
      });
    }

    if (risk.decision === "reject") {
      return routeAlert({
        level: "WARN",
        title: "Order rejected by Kris risk gate",
        message: `${stock.name || stock.symbol || "unknown"} ${signal.side || "hold"} rejected: ${risk.reason}`,
        source: "kris"
      });
    }

    if (signal.side === "buy" || signal.side === "sell") {
      return routeAlert({
        level: "INFO",
        title: `${String(signal.side).toUpperCase()} signal approved`,
        message: `${stock.name || stock.symbol || "unknown"} via ${signal.strategy || "strategy"}: ${signal.reason || risk.reason}`,
        source: signal.strategy || "strategy"
      });
    }

    return routeAlert({
      level: "INFO",
      title: "Strategy hold",
      message: `${stock.name || stock.symbol || "unknown"}: ${signal.reason || "no actionable signal"}`,
      source: signal.strategy || "strategy"
    });
  }

  return {
    routeAlert,
    flushInfoBuffer,
    mapRiskDecisionToAlert,
    getEvents() {
      return [...events];
    }
  };
}

export function minimumFeishuSeverity(level = "INFO") {
  const normalized = normalizeLevel(level);

  if (normalized === "FATAL" || normalized === "CRITICAL") {
    return "high";
  }

  if (normalized === "WARN") {
    return "medium";
  }

  return "low";
}
