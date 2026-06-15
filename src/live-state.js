import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export function createDefaultLiveState() {
  return {
    tradingStatus: "RUNNING",
    capital: 1_000_000,
    positions: [],
    todayPnl: 0,
    todayPnlPercent: 0,
    events: [],
    signals: [],
    orders: [],
    pnlHistory: [],
    control: {
      pauseBuying: false,
      forceClearAll: false,
      maxDailyLoss: -0.02,
      dryRun: true,
      riskPolicy: {
        maxPositions: 8,
        maxPositionPercent: 0.2,
        maxSectorPercent: 0.35,
        symbolBlacklist: [],
        eventKeywords: ["监管问询", "立案调查", "退市风险", "重大违法"],
        blockSt: true
      }
    },
    health: {
      qmtConnected: false,
      lastHeartbeat: null,
      errors24h: 0
    },
    updatedAt: ""
  };
}

function stamp(state) {
  return {
    ...state,
    updatedAt: new Date().toISOString()
  };
}

export function appendLiveEvent(state, event, maxKeep = 200) {
  const events = [
    ...(state.events || []),
    {
      level: String(event.level || "INFO").toUpperCase(),
      title: String(event.title || ""),
      message: String(event.message || ""),
      source: String(event.source || ""),
      timestamp: event.timestamp || new Date().toISOString()
    }
  ];

  return stamp({
    ...state,
    events: events.slice(-maxKeep)
  });
}

export function appendLiveOrder(state, order, maxKeep = 100) {
  const orders = [
    ...(state.orders || []),
    {
      symbol: String(order.symbol || order.code || ""),
      name: String(order.name || ""),
      side: String(order.side || ""),
      status: String(order.status || "pending"),
      quantity: Number(order.quantity || 0),
      price: Number(order.price || 0),
      amount: Number(order.amount || 0),
      strategy: String(order.strategy || ""),
      timestamp: order.timestamp || new Date().toISOString()
    }
  ];

  return stamp({
    ...state,
    orders: orders.slice(-maxKeep)
  });
}

export function appendLiveSignal(state, signal, maxKeep = 100) {
  const signals = [
    ...(state.signals || []),
    {
      strategy: String(signal.strategy || ""),
      symbol: String(signal.symbol || ""),
      name: String(signal.name || ""),
      side: String(signal.side || "hold"),
      reason: String(signal.reason || ""),
      score: Number(signal.score || 0),
      timestamp: signal.timestamp || new Date().toISOString()
    }
  ];

  return stamp({
    ...state,
    signals: signals.slice(-maxKeep)
  });
}

export function recordLiveEvaluation(state, { signal, risk, order, event } = {}) {
  let next = state;

  if (signal) {
    next = appendLiveSignal(next, signal);
  }

  if (event) {
    next = appendLiveEvent(next, event);
  }

  if (order && risk?.decision === "approve") {
    next = appendLiveOrder(next, {
      ...order,
      status: next.control?.dryRun === false ? "submitted" : "dry_run"
    });
  }

  return next;
}

export function updateLiveControl(state, patch = {}) {
  const allowed = new Set(["pauseBuying", "forceClearAll", "maxDailyLoss", "dryRun", "riskPolicy"]);
  const nextControl = { ...state.control };

  for (const [key, value] of Object.entries(patch || {})) {
    if (allowed.has(key)) {
      nextControl[key] = key === "riskPolicy" && value && typeof value === "object"
        ? {
            ...(nextControl.riskPolicy || createDefaultLiveState().control.riskPolicy),
            ...value
          }
        : value;
    }
  }

  return stamp({
    ...state,
    control: nextControl
  });
}

export function createLiveStateStore(stateFile = path.join("temp", "live_state.json")) {
  const resolved = path.resolve(stateFile);

  return {
    path: resolved,

    async load() {
      try {
        const raw = await readFile(resolved, "utf8");
        return {
          ...createDefaultLiveState(),
          ...JSON.parse(raw)
        };
      } catch {
        return createDefaultLiveState();
      }
    },

    async save(state) {
      await mkdir(path.dirname(resolved), { recursive: true });
      const next = stamp({
        ...createDefaultLiveState(),
        ...(state || {})
      });
      const tmp = `${resolved}.tmp`;
      await writeFile(tmp, JSON.stringify(next, null, 2), "utf8");
      await rename(tmp, resolved);
      return next;
    },

    async update(fn) {
      const current = await this.load();
      return this.save(fn(current));
    }
  };
}
