import test from "node:test";
import assert from "node:assert/strict";
import {
  getCandidateQuoteQuery,
  listCandidateQuoteQueries
} from "../src/candidate-refresh.js";

test("getCandidateQuoteQuery uses six digit A-share symbol before display name", () => {
  const candidates = [
    { name: "沪电股份", symbol: "002463" },
    { name: "中际旭创", symbol: "300308" }
  ];

  assert.equal(getCandidateQuoteQuery("沪电股份", candidates), "002463");
  assert.equal(getCandidateQuoteQuery("中际旭创", candidates), "300308");
});

test("listCandidateQuoteQueries returns unique refresh queries for the default pool", () => {
  const queries = listCandidateQuoteQueries([
    { name: "沪电股份", symbol: "002463" },
    { name: "沪电股份", symbol: "002463" },
    { name: "无代码样例" }
  ]);

  assert.deepEqual(queries, [
    { name: "沪电股份", query: "002463" },
    { name: "无代码样例", query: "无代码样例" }
  ]);
});
