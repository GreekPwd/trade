# A股交易体系模型网站 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a zero-dependency, interactive A-share trading system website that opens locally and helps users judge market regime, score candidate stocks, size positions, and follow a daily execution process.

**Architecture:** Use a static single-page application with semantic HTML, a distinct editorial trading-desk visual system, and a browser-side ES module app. Keep business logic in a separate pure module so the scoring and risk functions can be tested with Node's built-in test runner before wiring up the UI.

**Tech Stack:** HTML, CSS, browser ES modules, Node built-in `node:test`, PowerShell for local verification

---

### Task 1: Set up the app skeleton and logic test harness

**Files:**
- Create: `package.json`
- Create: `tests/model.test.js`

- [ ] **Step 1: Write the failing test**

```js
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPositionPlan,
  classifyMarketRegime,
  rankCandidates,
} from "../src/model.js";

test("classifyMarketRegime returns attack when score is high", () => {
  const result = classifyMarketRegime({
    trend: 90,
    turnover: 85,
    northbound: 80,
    limitBreakout: 75,
    breadth: 88,
    policy: 78,
  });

  assert.equal(result.mode, "进攻");
  assert.equal(result.bias, "主线趋势");
});

test("rankCandidates sorts candidates by weighted score", () => {
  const result = rankCandidates(
    [
      { name: "沪电股份", theme: 92, volumePrice: 89, earnings: 78, chips: 86, catalyst: 81, price: 32.6 },
      { name: "中际旭创", theme: 90, volumePrice: 84, earnings: 88, chips: 82, catalyst: 79, price: 141.2 },
    ],
    { theme: 0.3, volumePrice: 0.25, earnings: 0.15, chips: 0.15, catalyst: 0.15 }
  );

  assert.equal(result[0].name, "沪电股份");
  assert.ok(result[0].score > result[1].score);
});

test("buildPositionPlan sizes a position from capital and risk rules", () => {
  const result = buildPositionPlan({
    capital: 500000,
    riskPercent: 1,
    stopLossPercent: 6,
    entryPrice: 32.6,
    conviction: 0.9,
  });

  assert.equal(result.maxLoss, 5000);
  assert.ok(result.positionValue > 0);
  assert.ok(result.positionShares > 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/model.test.js`
Expected: FAIL because `../src/model.js` does not exist yet

- [ ] **Step 3: Write minimal implementation**

Create `src/model.js` with exported pure functions:

```js
export function classifyMarketRegime(inputs) {
  // weighted score + mode mapping
}

export function rankCandidates(candidates, weights) {
  // weighted sort
}

export function buildPositionPlan(options) {
  // risk-based position sizing
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/model.test.js`
Expected: PASS with 3 passing tests

### Task 2: Build the trading system UI structure

**Files:**
- Create: `index.html`
- Create: `src/app.js`
- Create: `src/data.js`
- Create: `styles.css`

- [ ] **Step 1: Create semantic layout**

Add sections for:

```html
<header class="hero"></header>
<main>
  <section id="regime"></section>
  <section id="candidates"></section>
  <section id="risk"></section>
  <section id="playbook"></section>
</main>
```

- [ ] **Step 2: Wire sample data**

Expose:

```js
export const marketInputs = { ... };
export const styleProfiles = { ... };
export const candidates = [ ... ];
export const playbooks = { ... };
```

- [ ] **Step 3: Connect UI to logic**

In `src/app.js`, read form inputs, call:

```js
classifyMarketRegime(marketInputs)
rankCandidates(candidates, activeWeights)
buildPositionPlan(positionInputs)
```

Render score cards, ranking table, and risk summary.

- [ ] **Step 4: Verify browser behavior**

Open `index.html`
Expected: page loads, controls respond, rankings and position outputs update on input changes

### Task 3: Apply the distinctive editorial trading-desk design

**Files:**
- Modify: `styles.css`
- Create: `assets/market-hero.png`

- [ ] **Step 1: Define theme tokens**

Add CSS variables for paper, ink, red, gold, teal, border, and shadows.

- [ ] **Step 2: Build layout and responsive rules**

Implement:

```css
.hero { min-height: 72vh; }
.section-grid { display: grid; }
@media (max-width: 900px) { ... }
```

- [ ] **Step 3: Add interaction polish**

Create hover states, slider accents, meter bars, sticky quick nav, and subtle reveal animation for stat blocks.

- [ ] **Step 4: Verify visual quality**

Open `index.html`
Expected: layout remains legible on desktop and mobile widths, text does not overflow, the page feels like a trading workstation rather than a generic AI landing page

### Task 4: Run completion checks

**Files:**
- Verify: `index.html`
- Verify: `tests/model.test.js`

- [ ] **Step 1: Run logic tests**

Run: `node --test tests/model.test.js`
Expected: PASS with all tests green

- [ ] **Step 2: Re-read feature checklist**

Confirm the final page includes:

```text
market regime engine
candidate scoring model
position sizing panel
execution and review checklist
```

- [ ] **Step 3: Open the final artifact**

Open: `index.html`
Expected: usable local website with complete interactive flow
