import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import {
  derivePositionAdvice,
  deriveProfitPercent,
  deriveRiskTag
} from "./qmt-analysis.js";

function trim(value) {
  return String(value || "").trim();
}

export function normalizeQmtConfigInput(input = {}) {
  return {
    userdataDir: trim(input.userdataDir),
    accountId: trim(input.accountId),
    pythonPath: trim(input.pythonPath) || "python",
    accountType: trim(input.accountType) || "stock"
  };
}

export async function resolveQmtConfig({
  env = process.env,
  configPath = path.resolve(process.cwd(), "qmt.config.json"),
  readFile: readConfigFile = readFile
} = {}) {
  if (trim(env.QMT_USERDATA_DIR) && trim(env.QMT_ACCOUNT_ID)) {
    return {
      userdataDir: trim(env.QMT_USERDATA_DIR),
      accountId: trim(env.QMT_ACCOUNT_ID),
      pythonPath: trim(env.QMT_PYTHON_PATH) || "python",
      accountType: trim(env.QMT_ACCOUNT_TYPE) || "stock"
    };
  }

  const raw = await readConfigFile(configPath, "utf8");
  const config = JSON.parse(raw);

  return normalizeQmtConfigInput(config);
}

export function parseQmtBridgeOutput(text) {
  const payload = JSON.parse(String(text || "{}"));

  if (!payload.ok) {
    const error = new Error(payload.error?.message || "QMT bridge failed");
    error.code = payload.error?.code || "QMT_BRIDGE_FAILED";
    throw error;
  }

  return {
    positions: (payload.positions || []).map((item) => {
      const normalized = {
        accountId: item.account_id || "",
        symbol: String(item.stock_code || "").replace(/\.(SH|SZ|BJ)$/i, ""),
        rawCode: item.stock_code || "",
        name: item.instrument_name || "",
        volume: Number(item.volume || 0),
        availableVolume: Number(item.can_use_volume || 0),
        avgPrice: Number(item.avg_price || 0),
        marketValue: Number(item.market_value || 0),
        lastPrice: item.last_price == null ? null : Number(item.last_price),
        profitRate: item.profit_rate == null ? null : Number(item.profit_rate),
        floatProfit: item.float_profit == null ? null : Number(item.float_profit),
        positionProfit: item.position_profit == null ? null : Number(item.position_profit)
      };

      return {
        ...normalized,
        profitPercent: deriveProfitPercent(normalized.profitRate),
        riskTag: deriveRiskTag(normalized)
      };
    })
  };
}

function defaultRunPython(pythonPath, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonPath, args, {
      cwd: process.cwd(),
      windowsHide: true
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });

    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });

    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve(stdout);
        return;
      }

      const error = new Error(stderr || `Python bridge exited with code ${code}`);
      error.code = "QMT_BRIDGE_PROCESS_ERROR";
      reject(error);
    });
  });
}

export function createQmtService({
  resolveConfig = () => resolveQmtConfig(),
  readConfig = () => resolveQmtConfig(),
  writeConfig = (configPath, content) => writeFile(configPath, content, "utf8"),
  runPython = defaultRunPython,
  scriptPath = path.join("python", "qmt_bridge.py"),
  configPath = path.resolve(process.cwd(), "qmt.config.json")
} = {}) {
  return {
    async getConfig() {
      return readConfig();
    },
    async saveConfig(input) {
      const config = normalizeQmtConfigInput(input);

      if (!config.userdataDir || !config.accountId) {
        const error = new Error("userdataDir and accountId are required");
        error.code = "QMT_CONFIG_INVALID";
        throw error;
      }

      await writeConfig(configPath, JSON.stringify(config, null, 2));
      return config;
    },
    async getPositions() {
      const config = await resolveConfig();

      if (!config.userdataDir || !config.accountId) {
        const error = new Error("QMT config is incomplete");
        error.code = "QMT_CONFIG_INVALID";
        throw error;
      }

      const output = await runPython(config.pythonPath, [
        scriptPath,
        "positions",
        "--userdata-dir",
        config.userdataDir,
        "--account-id",
        config.accountId,
        "--account-type",
        config.accountType || "stock"
      ]);

      return parseQmtBridgeOutput(output);
    }
  };
}

export { derivePositionAdvice };
