import test from "node:test";
import assert from "node:assert/strict";
import {
  countHighPriorityPositions,
  filterQmtPositions
} from "../src/qmt-terminal.js";

const samplePositions = [
  {
    symbol: "600519",
    profitPercent: 6.2,
    advice: { priorityScore: 88, adviceLabel: "减仓保护" }
  },
  {
    symbol: "300750",
    profitPercent: 3.1,
    advice: { priorityScore: 24, adviceLabel: "持有观察加仓" }
  },
  {
    symbol: "002594",
    profitPercent: -2.4,
    advice: { priorityScore: 62, adviceLabel: "高抛低吸观察" }
  }
];

test("filterQmtPositions supports all/high-risk/profitable/pending filters", () => {
  assert.equal(filterQmtPositions(samplePositions, "all").length, 3);
  assert.deepEqual(filterQmtPositions(samplePositions, "high-risk").map((item) => item.symbol), ["600519"]);
  assert.deepEqual(filterQmtPositions(samplePositions, "profitable").map((item) => item.symbol), ["600519", "300750"]);
  assert.deepEqual(filterQmtPositions(samplePositions, "pending").map((item) => item.symbol), ["600519", "002594"]);
});

test("countHighPriorityPositions counts urgent holdings only", () => {
  assert.equal(countHighPriorityPositions(samplePositions), 1);
});
