import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

function buildCandles({ length = 130, start = 20, drift = 0.1, curve = 0, volumeStart = 1000000, volumeDrift = 10000 }) {
  return Array.from({ length }, (_, index) => {
    const close = start + drift * index + curve * index * index;
    return {
      time: `2026-01-${String((index % 28) + 1).padStart(2, "0")}`,
      open: Number((close - 0.1).toFixed(2)),
      high: Number((close + 0.4).toFixed(2)),
      low: Number((close - 0.4).toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: Math.max(1, Math.round(volumeStart + volumeDrift * index))
    };
  });
}

function waitForServer(child) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("server did not start in time")), 10000);

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      const match = text.match(/Server running at (http:\/\/[^\s]+)/);

      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });

    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited before start: ${code}`));
    });
  });
}

test("server passes POST request bodies into app handler", async () => {
  const child = spawn(process.execPath, ["server.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "5573"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  try {
    const baseUrl = await waitForServer(child);
    const payload = {
      capital: 500000,
      marketMode: "均衡",
      sectors: [
        { name: "AI算力", memberCount: 42, candles: buildCandles({ start: 18, drift: 0.14, curve: 0.0018, volumeDrift: 30000 }) },
        { name: "银行", memberCount: 36, candles: buildCandles({ start: 10, drift: 0.03, curve: 0, volumeDrift: 2000 }) }
      ],
      candidates: [
        { symbol: "300001", name: "强势科技", sector: "AI算力", candles: buildCandles({ start: 18, drift: 0.16, curve: 0.0015, volumeDrift: 22000 }) }
      ]
    };

    const response = await fetch(`${baseUrl}/api/quant/dashboard`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.topSectors[0].name, "AI算力");
    assert.equal(body.picks[0].symbol, "300001");
  } finally {
    child.kill();
  }
});
