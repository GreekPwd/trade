# A股个股自动技术分析 Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add A-share stock search/import with server-proxied daily data fetching, technical indicators, support/resistance levels, and action guidance.

**Architecture:** Keep the current static app and extend the local Node server with `/api/stock/*` endpoints backed by a free Eastmoney data adapter. Reuse the existing browser-side technical analysis engine, extend it with support/resistance and scenario-based action advice, then wire a new stock research workflow into the current UI.

**Tech Stack:** Node.js ESM, browser ES modules, technicalindicators, lightweight-charts, Node test runner, Playwright smoke test

---

### Task 1: Add failing tests for market data parsing and analysis outputs

**Files:**
- Create: `tests/market-data-service.test.js`
- Modify: `tests/model.test.js`
- Create: `src/market-data-service.js`

**Step 1: Write the failing tests**

- Add tests for:
  - resolving an A-share search result from mock Eastmoney payload
  - parsing daily klines into normalized candles
  - parsing imported stock text into unique symbols
  - producing support/resistance levels and scenario-based action labels

**Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL because `src/market-data-service.js` exports and new analysis fields do not exist yet.

**Step 3: Write minimal implementation**

- Create the pure market data helper module with only the functions required by the failing tests.
- Extend the technical analysis core with support/resistance and action-plan output.

**Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS for new unit tests.

### Task 2: Add the Eastmoney-backed server API

**Files:**
- Modify: `server.js`
- Modify: `src/market-data-service.js`

**Step 1: Write the failing test**

- Add tests that verify:
  - missing query returns a client error from the request handler
  - successful daily lookup returns normalized JSON
  - upstream stock-not-found maps to a 404-style response payload

**Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL because the request handler or route logic does not yet implement the API.

**Step 3: Write minimal implementation**

- Refactor the server into a reusable request handler
- Add `/api/stock/search` and `/api/stock/daily`
- Keep static file serving behavior unchanged

**Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

### Task 3: Add browser-side market data client and import parsing flow

**Files:**
- Create: `src/market-data.js`
- Modify: `src/app.js`

**Step 1: Write the failing test**

- Add tests for:
  - import text parsing produces the expected stock list
  - browser-side state update paths can consume normalized stock payloads

**Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL because the browser client and parsing helpers are missing.

**Step 3: Write minimal implementation**

- Add API wrappers for stock search and daily fetch
- Add import text parsing helper
- Add app state for loaded research stocks

**Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

### Task 4: Add the stock research UI

**Files:**
- Modify: `index.html`
- Modify: `styles.css`
- Modify: `src/app.js`

**Step 1: Write the failing UI expectation**

- Update the smoke test to expect:
  - stock research controls
  - successful analysis of a real A-share symbol
  - visible support/resistance/action guidance

**Step 2: Run test to verify it fails**

Run: `npm run test:ui`
Expected: FAIL because the controls and new content do not exist yet.

**Step 3: Write minimal implementation**

- Add stock search input, analyze button, import control, watchlist panel, loading/error states
- Reuse the existing chart/detail panel for selected loaded stocks
- Preserve the current sample-candidate flow as fallback

**Step 4: Run test to verify it passes**

Run: `npm run test:ui`
Expected: PASS

### Task 5: Update docs and perform full verification

**Files:**
- Modify: `README.md`
- Modify: `task_plan.md`
- Modify: `progress.md`
- Modify: `findings.md`

**Step 1: Update docs**

- Document the new A-share analysis workflow, API behavior, and import format

**Step 2: Run full verification**

Run: `npm run verify`
Expected: PASS

**Step 3: Review requirements coverage**

- Confirm the implementation now supports:
  - arbitrary A-share search/input
  - import list analysis
  - auto daily data fetch
  - indicators, support/resistance, and action guidance
  - future ETF API extension point
