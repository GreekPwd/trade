import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  buildFeishuPostMessage,
  createFeishuService,
  normalizeFeishuConfigInput,
  signFeishuRequest
} from "../src/feishu-service.js";

test("normalizeFeishuConfigInput trims and defaults fields", () => {
  const result = normalizeFeishuConfigInput({
    webhookUrl: " https://open.feishu.cn/open-apis/bot/v2/hook/test ",
    secret: " secret ",
    keyword: " 策略提醒 ",
    enabled: true,
    autoAlertEnabled: false
  });

  assert.deepEqual(result, {
    webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/test",
    secret: "secret",
    keyword: "策略提醒",
    enabled: true,
    autoAlertEnabled: false
  });
});

test("signFeishuRequest follows timestamp newline secret hmac-sha256 base64", () => {
  const timestamp = 1700000000;
  const secret = "my-secret";
  const message = `${timestamp}\n${secret}`;
  const expected = crypto
    .createHmac("sha256", message)
    .update("")
    .digest("base64");

  const result = signFeishuRequest(timestamp, secret);

  assert.equal(result, expected);
});

test("buildFeishuPostMessage creates post payload with keyword-prefixed title", () => {
  const result = buildFeishuPostMessage({
    title: "持仓体检报告",
    lines: ["第一行", "第二行"],
    keyword: "策略提醒"
  });

  assert.equal(result.msg_type, "post");
  assert.equal(result.content.post["zh-CN"].title, "策略提醒 持仓体检报告");
  assert.equal(result.content.post["zh-CN"].content[0][0].text, "第一行");
});

test("createFeishuService posts signed payload to webhook", async () => {
  const calls = [];
  const service = createFeishuService({
    resolveConfig: async () => ({
      webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/test",
      secret: "my-secret",
      keyword: "策略提醒",
      enabled: true,
      autoAlertEnabled: true
    }),
    postJson: async (url, payload) => {
      calls.push({ url, payload });
      return { code: 0, msg: "success" };
    },
    now: () => 1700000000
  });

  await service.sendMessage({
    title: "持仓异动提醒",
    lines: ["贵州茅台 -> 减仓保护"]
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://open.feishu.cn/open-apis/bot/v2/hook/test");
  assert.equal(calls[0].payload.msg_type, "post");
  assert.equal(calls[0].payload.timestamp, 1700000000);
  assert.ok(calls[0].payload.sign);
});
