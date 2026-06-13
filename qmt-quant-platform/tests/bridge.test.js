import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("qmt_bridge status returns structured mock-mode json", () => {
  const result = spawnSync("python", ["python/qmt_bridge.py", "status"], {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8"
  });

  assert.equal(result.status, 0);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.code, "MOCK_MODE");
  assert.equal(payload.connected, false);
});
