# 技术分析优先工作台改版 Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Redesign the frontend into a navigation-based trading workbench that defaults to technical analysis and demotes lower-value modules from the first screen.

**Architecture:** Keep the existing business logic, market/QMT/Feishu integrations, and tests, but replace the page shell with a navigation-driven workbench. Technical analysis becomes the default route-like panel, while market regime, candidate pool, risk, and playbook become secondary panels.

**Tech Stack:** Static HTML, CSS, browser ES modules, lightweight-charts, technicalindicators, Node server, Playwright smoke test

---

### Task 1: Add failing UI expectations for the new workbench shell

**Files:**
- Modify: `tests/ui-smoke.py`

**Step 1: Write the failing expectation**

- Expect:
  - compact top bar instead of large hero assumptions
  - navigation tabs
  - default technical-analysis workspace visible
  - secondary modules hidden until selected

**Step 2: Run test to verify it fails**

Run: `npm run test:ui`
Expected: FAIL because the old page shell still exists.

### Task 2: Rebuild the page structure around navigation

**Files:**
- Modify: `index.html`
- Modify: `src/app.js`

**Step 1: Write minimal implementation**

- Replace large hero with compact top status bar
- Replace anchor nav with tab-like main navigation
- Group content into workbench panels

**Step 2: Run verification**

Run: `npm test`
Expected: PASS

### Task 3: Redesign styles for the workbench

**Files:**
- Modify: `styles.css`

**Step 1: Write minimal implementation**

- Create:
  - compact top bar
  - workbench tab nav
  - three-column technical page
  - cleaner secondary pages

**Step 2: Run UI verification**

Run: `npm run test:ui`
Expected: progress toward passing

### Task 4: Wire navigation and default technical-analysis focus

**Files:**
- Modify: `src/app.js`

**Step 1: Write minimal implementation**

- Add active section state
- Default to `technical`
- Keep existing analysis/QMT/Feishu interactions working inside the new shell

**Step 2: Run full verification**

Run: `npm run verify`
Expected: PASS

### Task 5: Update docs

**Files:**
- Modify: `README.md`
- Modify: `progress.md`
- Modify: `findings.md`

**Step 1: Document the new workbench structure**

- Explain the navigation-first layout
- Explain that technical analysis is now the default page

**Step 2: Final verification**

Run: `npm run verify`
Expected: PASS
