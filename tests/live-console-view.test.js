import test from "node:test";
import assert from "node:assert/strict";
import {
  buildLiveConsoleView,
  selectDefaultStrategy
} from "../src/live-console-view.js";

test("selectDefaultStrategy prefers dragon picker then macd then first available strategy", () => {
  assert.equal(selectDefaultStrategy([{ name: "grid_classic" }, { name: "dragon_picker" }]), "dragon_picker");
  assert.equal(selectDefaultStrategy([{ name: "grid_classic" }, { name: "macd_1d" }]), "macd_1d");
  assert.equal(selectDefaultStrategy([{ name: "turtle_donchian" }]), "turtle_donchian");
  assert.equal(selectDefaultStrategy([]), "");
});

test("buildLiveConsoleView summarizes live state strategy signal and risk decision", () => {
  const view = buildLiveConsoleView({
    liveState: {
      tradingStatus: "RUNNING",
      capital: 1000000,
      todayPnlPercent: -0.006,
      control: { dryRun: true, pauseBuying: true, maxDailyLoss: -0.02 },
      events: [{ level: "WARN", title: "risk", message: "pause buying" }],
      orders: [{ symbol: "300001", side: "buy", status: "dry_run" }]
    },
    strategies: {
      items: [
        { name: "dragon_momentum", label: "Dragon Momentum", group: "momentum" },
        { name: "grid_classic", label: "Classic Grid", group: "technical" }
      ]
    },
    selectedStrategy: "dragon_momentum",
    signal: {
      strategy: "dragon_momentum",
      side: "buy",
      score: 0.82,
      reason: "leader setup",
      metadata: { label: "Dragon Momentum", group: "momentum" }
    },
    risk: {
      decision: "reject",
      reason: "pause buying",
      failedRules: [{ name: "pause_buying" }],
      rules: [{ name: "pause_buying", passed: false }]
    }
  });

  assert.equal(view.statusLabel, "RUNNING");
  assert.equal(view.controlBadges.some((item) => item.key === "pauseBuying" && item.active), true);
  assert.equal(view.strategyOptions.length, 2);
  assert.equal(view.signalBadge, "BUY");
  assert.equal(view.riskTone, "reject");
  assert.equal(view.lastEvent, "risk: pause buying");
  assert.equal(view.lastOrder, "300001 buy dry_run");
});
