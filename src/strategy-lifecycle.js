import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const LIFECYCLE_STAGES = [
  "incubating",
  "paper",
  "probation",
  "production",
  "retired"
];

function defaultKpi() {
  return {
    rolling30dSharpe: 0,
    rolling30dReturn: 0,
    rolling30dMaxdd: 0,
    daysSincePromotion: 0,
    consecutiveLowSharpeDays: 0,
    totalTrades: 0,
    winRate: 0,
    walkForwardIsOosRatio: 0
  };
}

export function createDefaultLifecycleRegistry(totalCapital = 1_000_000) {
  return {
    totalCapital,
    updatedAt: "",
    strategies: {}
  };
}

function suggestCapitalPct(stage) {
  return {
    incubating: 0,
    paper: 0,
    probation: 0.05,
    production: 0.3,
    retired: 0
  }[stage] ?? 0;
}

export function createStrategyRecord(name, description = "", stage = "incubating", totalCapital = 1_000_000) {
  const capitalPct = suggestCapitalPct(stage);

  return {
    name,
    description,
    stage,
    capitalAllocated: totalCapital * capitalPct,
    capitalPct,
    kpi: defaultKpi(),
    createdAt: new Date().toISOString().slice(0, 10),
    lastUpdated: new Date().toISOString().slice(0, 10),
    history: [{
      timestamp: new Date().toISOString(),
      from: null,
      to: stage,
      reason: "新建"
    }]
  };
}

function explainMigration(record, oldStage, newStage) {
  const kpi = record.kpi || defaultKpi();

  if (newStage === "retired") {
    if (kpi.rolling30dMaxdd > 0.2) {
      return `30日最大回撤 ${(kpi.rolling30dMaxdd * 100).toFixed(1)}% 超过 20%, 强制退役`;
    }

    return `连续 ${kpi.consecutiveLowSharpeDays} 天 Sharpe 低于阈值`;
  }

  if (newStage === "paper") {
    return `Walk-Forward IS/OOS 比例 ${kpi.walkForwardIsOosRatio.toFixed(2)} >= 0.70, 通过孵化`;
  }

  if (newStage === "probation") {
    return `纸交易 ${kpi.daysSincePromotion} 天, 收益 ${(kpi.rolling30dReturn * 100).toFixed(2)}%, 回撤 ${(kpi.rolling30dMaxdd * 100).toFixed(2)}%, 通过试用门槛`;
  }

  if (newStage === "production") {
    return `试用期 Sharpe ${kpi.rolling30dSharpe.toFixed(2)} > 0.5, 升为主力`;
  }

  return `${oldStage} -> ${newStage}`;
}

function decideNextStage(record) {
  const kpi = record.kpi || defaultKpi();
  const stage = record.stage;

  if (kpi.rolling30dMaxdd > 0.2) {
    return "retired";
  }

  if (stage === "incubating" && kpi.walkForwardIsOosRatio >= 0.7) {
    return "paper";
  }

  if (
    stage === "paper" &&
    kpi.daysSincePromotion >= 20 &&
    kpi.rolling30dReturn > 0 &&
    kpi.rolling30dMaxdd < 0.05
  ) {
    return "probation";
  }

  if (
    stage === "probation" &&
    kpi.daysSincePromotion >= 20 &&
    kpi.rolling30dSharpe > 0.5
  ) {
    return "production";
  }

  if (stage === "production" && kpi.consecutiveLowSharpeDays >= 14) {
    return "retired";
  }

  return null;
}

export function registerStrategy(registry, name, description = "", initialStage = "incubating") {
  const safeRegistry = {
    ...createDefaultLifecycleRegistry(registry.totalCapital),
    ...registry,
    strategies: { ...(registry.strategies || {}) }
  };

  if (safeRegistry.strategies[name]) {
    return safeRegistry;
  }

  safeRegistry.strategies[name] = createStrategyRecord(
    name,
    description,
    initialStage,
    safeRegistry.totalCapital
  );
  safeRegistry.updatedAt = new Date().toISOString();
  return safeRegistry;
}

export function updateStrategyKpi(registry, name, patch = {}) {
  const record = registry.strategies?.[name];

  if (!record) {
    const error = new Error(`Strategy "${name}" is not registered`);
    error.code = "STRATEGY_NOT_REGISTERED";
    throw error;
  }

  return {
    ...registry,
    strategies: {
      ...registry.strategies,
      [name]: {
        ...record,
        kpi: {
          ...record.kpi,
          ...patch
        },
        lastUpdated: new Date().toISOString().slice(0, 10)
      }
    },
    updatedAt: new Date().toISOString()
  };
}

export function evaluateLifecycle(registry) {
  const migrations = [];
  const strategies = { ...(registry.strategies || {}) };

  for (const [name, record] of Object.entries(strategies)) {
    const nextStage = decideNextStage(record);

    if (!nextStage || nextStage === record.stage) {
      continue;
    }

    const capitalPct = suggestCapitalPct(nextStage);
    const updated = {
      ...record,
      stage: nextStage,
      capitalPct,
      capitalAllocated: registry.totalCapital * capitalPct,
      kpi: {
        ...record.kpi,
        daysSincePromotion: 0
      },
      history: [
        ...(record.history || []),
        {
          timestamp: new Date().toISOString(),
          from: record.stage,
          to: nextStage,
          reason: explainMigration(record, record.stage, nextStage)
        }
      ],
      lastUpdated: new Date().toISOString().slice(0, 10)
    };

    strategies[name] = updated;
    migrations.push({
      name,
      from: record.stage,
      to: nextStage,
      reason: explainMigration(record, record.stage, nextStage)
    });
  }

  return {
    registry: {
      ...registry,
      strategies,
      updatedAt: new Date().toISOString()
    },
    migrations
  };
}

export function seedDefaultLifecycleRegistry(totalCapital = 1_000_000) {
  const names = [
    ["macd_1d", "日K MACD 12/26/9 波段策略"],
    ["dragon_picker", "龙头首板战法简化版"],
    ["multi_factor_top", "动量+RSI+乖离多因子轻量版"],
    ["turtle_donchian", "海龟唐奇安 20入/10出"],
    ["ml_prob", "ML 概率因子 (JS 轻量版)"]
  ];

  return names.reduce(
    (registry, [name, description], index) =>
      registerStrategy(registry, name, description, index < 2 ? "paper" : "incubating"),
    createDefaultLifecycleRegistry(totalCapital)
  );
}

export function summarizeLifecycle(registry) {
  const groups = Object.fromEntries(LIFECYCLE_STAGES.map((stage) => [stage, []]));

  for (const record of Object.values(registry.strategies || {})) {
    groups[record.stage]?.push(record);
  }

  return {
    totalCapital: registry.totalCapital,
    updatedAt: registry.updatedAt,
    counts: Object.fromEntries(
      LIFECYCLE_STAGES.map((stage) => [stage, groups[stage]?.length || 0])
    ),
    strategies: Object.values(registry.strategies || {}).map((record) => ({
      name: record.name,
      stage: record.stage,
      capitalPct: record.capitalPct,
      capitalAllocated: record.capitalAllocated,
      kpi: record.kpi
    }))
  };
}

export function createLifecycleStore(registryFile = path.join("temp", "strategy_registry.json")) {
  const resolved = path.resolve(registryFile);

  return {
    path: resolved,

    async load() {
      try {
        const raw = await readFile(resolved, "utf8");
        return {
          ...createDefaultLifecycleRegistry(),
          ...JSON.parse(raw)
        };
      } catch {
        return seedDefaultLifecycleRegistry();
      }
    },

    async save(registry) {
      await mkdir(path.dirname(resolved), { recursive: true });
      const next = {
        ...createDefaultLifecycleRegistry(),
        ...(registry || {}),
        updatedAt: new Date().toISOString()
      };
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
