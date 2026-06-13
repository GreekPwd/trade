import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_QMT_INSTALL_PATH,
  normalizeQmtConfig
} from "../src/qmt/config.js";
import {
  buildMockAccount,
  getQmtStatus,
  previewLiveOrder
} from "../src/qmt/status.js";

test("normalizeQmtConfig defaults to the user's JHJZSP install path and mock mode", () => {
  const config = normalizeQmtConfig({});

  assert.equal(config.installPath, DEFAULT_QMT_INSTALL_PATH);
  assert.equal(config.accountType, "stock");
  assert.equal(config.mode, "mock");
  assert.equal(config.liveTradingEnabled, false);
});

test("getQmtStatus reports mock mode before login validation", () => {
  const status = getQmtStatus(normalizeQmtConfig({}));

  assert.equal(status.connected, false);
  assert.equal(status.code, "MOCK_MODE");
  assert.match(status.message, /未登录|mock/);
});

test("previewLiveOrder refuses real order execution in the first version", () => {
  const result = previewLiveOrder({ symbol: "600519", side: "buy", quantity: 100 });

  assert.equal(result.allowed, false);
  assert.equal(result.code, "LIVE_TRADING_DISABLED");
});

test("buildMockAccount returns deterministic paper account data", () => {
  const account = buildMockAccount();

  assert.equal(account.mode, "mock");
  assert.equal(account.positions.length >= 2, true);
  assert.equal(account.cash > 0, true);
});
