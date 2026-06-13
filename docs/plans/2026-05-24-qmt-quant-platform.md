# QMT Quant Platform Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a standalone miniQMT-inspired quant trading website platform that works in mock mode before the user logs into 国泰君弘君智.

**Architecture:** Create `qmt-quant-platform` under the current workspace. Use a Node server for static hosting and JSON APIs, browser ES modules for the app shell, and a Python bridge boundary for future xtquant integration. Keep live trading disabled in this first version.

**Tech Stack:** Node.js ES modules, built-in `node:test`, browser HTML/CSS/JS, Python bridge placeholder, current project's technical analysis patterns.

---

### Task 1: Scaffold Project

**Files:**
- Create: `qmt-quant-platform/package.json`
- Create: `qmt-quant-platform/server.js`
- Create: `qmt-quant-platform/index.html`
- Create: `qmt-quant-platform/styles.css`
- Create: `qmt-quant-platform/src/web/app.js`
- Create: `qmt-quant-platform/tests/server.test.js`

**Step 1: Write failing server tests**

Test `/api/health` and `/api/bootstrap` before implementation.

**Step 2: Run tests**

Run: `node --test qmt-quant-platform/tests/*.test.js`

Expected: fail because files do not exist yet.

**Step 3: Implement minimal server**

Create a static server with health and bootstrap routes.

**Step 4: Run tests**

Expected: server tests pass.

---

### Task 2: Add QMT Configuration Module

**Files:**
- Create: `qmt-quant-platform/src/qmt/config.js`
- Create: `qmt-quant-platform/src/qmt/status.js`
- Create: `qmt-quant-platform/tests/qmt.test.js`

**Step 1: Write failing tests**

Cover default install path `D:\workspace\JHJZSP\JHJZSP`, mock mode, and disabled live trading.

**Step 2: Implement config/status**

Normalize QMT config and return `MOCK_MODE` / `QMT_NOT_LOGGED_IN` status.

**Step 3: Run tests**

Expected: QMT tests pass.

---

### Task 3: Add Technical Analysis Module

**Files:**
- Create: `qmt-quant-platform/src/analysis/indicators.js`
- Create: `qmt-quant-platform/src/analysis/trade-plan.js`
- Create: `qmt-quant-platform/src/data/sample-market.js`
- Create: `qmt-quant-platform/tests/analysis.test.js`

**Step 1: Write failing tests**

Assert a sample symbol returns EMA, RSI, ATR, MACD, score, support/resistance, stop loss, and targets.

**Step 2: Implement indicators and plan**

Use local lightweight indicator functions so the platform has no fragile external runtime dependency.

**Step 3: Run tests**

Expected: analysis tests pass.

---

### Task 4: Add Strategy and Risk Engine

**Files:**
- Create: `qmt-quant-platform/src/strategy/presets.js`
- Create: `qmt-quant-platform/src/strategy/evaluate.js`
- Create: `qmt-quant-platform/tests/strategy.test.js`

**Step 1: Write failing tests**

Cover trend-follow allow, weak trend watch-only, and live order block.

**Step 2: Implement strategy engine**

Return action, confidence, blocked flag, and reasons.

**Step 3: Run tests**

Expected: strategy tests pass.

---

### Task 5: Build Website Shell

**Files:**
- Modify: `qmt-quant-platform/index.html`
- Modify: `qmt-quant-platform/styles.css`
- Modify: `qmt-quant-platform/src/web/app.js`

**Step 1: Implement UI**

Dashboard sections:
- QMT status
- Account summary
- Strategy signal
- Technical analysis
- Risk controls
- Bridge setup

**Step 2: Manual smoke**

Run: `npm --prefix qmt-quant-platform run dev`

Open: `http://127.0.0.1:6173/`

Expected: platform loads in mock mode and shows no real trading enabled.

---

### Task 6: Python Bridge Placeholder

**Files:**
- Create: `qmt-quant-platform/python/qmt_bridge.py`
- Create: `qmt-quant-platform/tests/bridge.test.js`

**Step 1: Write failing tests**

Run bridge status and assert JSON output with mode and status code.

**Step 2: Implement placeholder**

Return structured JSON without requiring QMT login.

**Step 3: Run tests**

Expected: bridge tests pass.

---

### Task 7: Verify

**Files:**
- Modify: `qmt-quant-platform/README.md`

**Step 1: Run complete verification**

Run: `npm --prefix qmt-quant-platform run verify`

Expected: all tests pass.

**Step 2: Start dev server**

Run: `npm --prefix qmt-quant-platform run dev`

Expected: server prints local URL.
