import crypto from "node:crypto";
import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";

function trim(value) {
  return String(value || "").trim();
}

export function normalizeFeishuConfigInput(input = {}) {
  return {
    webhookUrl: trim(input.webhookUrl),
    secret: trim(input.secret),
    keyword: trim(input.keyword),
    enabled: Boolean(input.enabled),
    autoAlertEnabled: Boolean(input.autoAlertEnabled)
  };
}

export function signFeishuRequest(timestamp, secret) {
  const stringToSign = `${timestamp}\n${secret}`;
  return crypto
    .createHmac("sha256", stringToSign)
    .update("")
    .digest("base64");
}

export function buildFeishuPostMessage({ title, lines, keyword = "" }) {
  const safeTitle = trim(keyword) ? `${trim(keyword)} ${trim(title)}` : trim(title);
  const contentLines = (lines || []).map((line) => [{ tag: "text", text: String(line) }]);

  return {
    msg_type: "post",
    content: {
      post: {
        "zh-CN": {
          title: safeTitle,
          content: contentLines
        }
      }
    }
  };
}

async function defaultPostJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    throw new Error(`Feishu webhook request failed with status ${response.status}`);
  }

  return response.json();
}

async function readFeishuConfig({
  configPath = path.resolve(process.cwd(), "feishu.config.json"),
  readConfigFile = readFile
} = {}) {
  const raw = await readConfigFile(configPath, "utf8");
  return normalizeFeishuConfigInput(JSON.parse(raw));
}

export function createFeishuService({
  resolveConfig = () => readFeishuConfig(),
  readConfig = () => readFeishuConfig(),
  writeConfig = (configPath, content) => writeFile(configPath, content, "utf8"),
  postJson = defaultPostJson,
  now = () => Math.floor(Date.now() / 1000),
  configPath = path.resolve(process.cwd(), "feishu.config.json")
} = {}) {
  return {
    async getConfig() {
      return readConfig();
    },
    async saveConfig(input) {
      const config = normalizeFeishuConfigInput(input);

      if (!config.webhookUrl) {
        const error = new Error("webhookUrl is required");
        error.code = "FEISHU_CONFIG_INVALID";
        throw error;
      }

      await writeConfig(configPath, JSON.stringify(config, null, 2));
      return config;
    },
    async sendMessage({ title, lines }) {
      const config = await resolveConfig();

      if (!config.enabled) {
        const error = new Error("Feishu alerting is disabled");
        error.code = "FEISHU_DISABLED";
        throw error;
      }

      if (!config.webhookUrl) {
        const error = new Error("Feishu webhookUrl is required");
        error.code = "FEISHU_CONFIG_INVALID";
        throw error;
      }

      const payload = buildFeishuPostMessage({
        title,
        lines,
        keyword: config.keyword
      });

      if (config.secret) {
        const timestamp = now();
        payload.timestamp = timestamp;
        payload.sign = signFeishuRequest(timestamp, config.secret);
      }

      const result = await postJson(config.webhookUrl, payload);
      return {
        delivered: true,
        result
      };
    }
  };
}
