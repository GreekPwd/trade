import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("package scripts expose GitHub push and Aliyun deploy commands", async () => {
  const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

  assert.match(packageJson.scripts["push:github"], /scripts\/push-github\.ps1|scripts\\push-github\.ps1/);
  assert.match(packageJson.scripts["deploy:aliyun"], /scripts\/deploy-aliyun\.ps1|scripts\\deploy-aliyun\.ps1/);
  assert.match(packageJson.scripts.deploy, /scripts\/deploy-all\.ps1|scripts\\deploy-all\.ps1/);
});

test("Aliyun deploy script publishes market data provider environment", async () => {
  const script = await readFile(new URL("../scripts/deploy-aliyun.ps1", import.meta.url), "utf8");

  assert.match(script, /MarketDataProvider/);
  assert.match(script, /Environment=MARKET_DATA_PROVIDER=\$MarketDataProvider/);
  assert.match(script, /qmt-quant-platform-deploy\.zip/);
});
