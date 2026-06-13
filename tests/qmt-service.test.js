import test from "node:test";
import assert from "node:assert/strict";
import {
  createQmtService,
  derivePositionAdvice,
  normalizeQmtConfigInput,
  parseQmtBridgeOutput,
  resolveQmtConfig
} from "../src/qmt-service.js";

test("resolveQmtConfig prefers environment variables", async () => {
  const result = await resolveQmtConfig({
    env: {
      QMT_USERDATA_DIR: "D:\\QMT\\userdata_mini",
      QMT_ACCOUNT_ID: "12345678",
      QMT_PYTHON_PATH: "C:\\Python313\\python.exe"
    },
    readFile: async () => {
      throw new Error("should not read config file");
    }
  });

  assert.deepEqual(result, {
    userdataDir: "D:\\QMT\\userdata_mini",
    accountId: "12345678",
    pythonPath: "C:\\Python313\\python.exe",
    accountType: "stock"
  });
});

test("resolveQmtConfig falls back to json config file", async () => {
  const result = await resolveQmtConfig({
    env: {},
    configPath: "qmt.config.json",
    readFile: async () => JSON.stringify({
      userdataDir: "D:\\QMT\\userdata_mini",
      accountId: "87654321",
      pythonPath: "python",
      accountType: "stock"
    })
  });

  assert.equal(result.accountId, "87654321");
  assert.equal(result.userdataDir, "D:\\QMT\\userdata_mini");
});

test("parseQmtBridgeOutput normalizes position rows", () => {
  const payload = {
    ok: true,
    positions: [
      {
        stock_code: "600519.SH",
        instrument_name: "贵州茅台",
        volume: 500,
        can_use_volume: 400,
        avg_price: 1600.5,
        market_value: 815000,
        last_price: 1630,
        profit_rate: 0.018,
        float_profit: 14500
      }
    ]
  };

  const result = parseQmtBridgeOutput(JSON.stringify(payload));

  assert.equal(result.positions[0].symbol, "600519");
  assert.equal(result.positions[0].name, "贵州茅台");
  assert.equal(result.positions[0].availableVolume, 400);
  assert.equal(result.positions[0].profitPercent, 1.8);
  assert.equal(result.positions[0].riskTag, "盈利持仓");
});

test("createQmtService invokes python bridge with resolved config", async () => {
  const calls = [];
  const service = createQmtService({
    resolveConfig: async () => ({
      userdataDir: "D:\\QMT\\userdata_mini",
      accountId: "12345678",
      pythonPath: "python",
      accountType: "stock"
    }),
    runPython: async (pythonPath, args) => {
      calls.push({ pythonPath, args });
      return JSON.stringify({ ok: true, positions: [] });
    },
    scriptPath: "python/qmt_bridge.py"
  });

  await service.getPositions();

  assert.equal(calls.length, 1);
  assert.equal(calls[0].pythonPath, "python");
  assert.deepEqual(calls[0].args, [
    "python/qmt_bridge.py",
    "positions",
    "--userdata-dir",
    "D:\\QMT\\userdata_mini",
    "--account-id",
    "12345678",
    "--account-type",
    "stock"
  ]);
});

test("derivePositionAdvice marks weak profitable positions for protective hold", () => {
  const result = derivePositionAdvice({
    riskTag: "盈利持仓",
    profitPercent: 8.2,
    availableVolume: 500,
    analysis: {
      actionPlan: {
        actionLabel: "等待修复"
      },
      trend: {
        state: "观望"
      }
    }
  });

  assert.equal(result.adviceLabel, "减仓保护");
  assert.equal(result.priorityScore >= 80, true);
});

test("derivePositionAdvice marks strong positions as hold or add-watch", () => {
  const result = derivePositionAdvice({
    riskTag: "盈利持仓",
    profitPercent: 12.5,
    availableVolume: 800,
    analysis: {
      actionPlan: {
        actionLabel: "可突破跟随"
      },
      trend: {
        state: "多头趋势"
      }
    }
  });

  assert.equal(result.adviceLabel, "持有观察加仓");
  assert.equal(result.priorityScore < 50, true);
});

test("normalizeQmtConfigInput trims and validates config fields", () => {
  const result = normalizeQmtConfigInput({
    userdataDir: " D:\\QMT\\userdata_mini ",
    accountId: " 12345678 ",
    pythonPath: " C:\\Python313\\python.exe ",
    accountType: " stock "
  });

  assert.deepEqual(result, {
    userdataDir: "D:\\QMT\\userdata_mini",
    accountId: "12345678",
    pythonPath: "C:\\Python313\\python.exe",
    accountType: "stock"
  });
});
