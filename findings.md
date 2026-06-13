# Findings

## 2026-05-05

- Existing plan/spec live under `docs/superpowers/specs` and `docs/superpowers/plans`.
- Current implementation already includes:
  - market regime engine
  - candidate ranking model
  - position sizing panel
  - execution checklist UI
- Current `buildPositionPlan()` issue:
  - `capital: 0` still returns `positionShares: 100` and a non-zero `positionValue`
  - this conflicts with the design's requirement for protective prompts on unreasonable risk inputs
- Candidate/risk UI currently lacks an explicit "空仓也是策略" style protection message for weak setups.

## 2026-05-05 Follow-up

- Added model-level protection states for:
  - invalid/insufficient capital
  - low risk tolerance combined with overly wide stop loss
- Added UI rendering for a highlighted protection message inside the risk panel.
- Added a second layer of protection:
  - when market mode is `防守` and candidate setup quality is weak, the model returns a no-trade state
  - the candidate panel now explains why the user should prefer waiting
- Final execution-batch verification:
  - `npm test` passes with 6 tests
  - local server responds `200` for `/`, `/styles.css`, `/src/app.js`, `/src/model.js`, and `/assets/market-hero.png`
  - browser-use IAB backend is unavailable in the current Codex environment
  - equivalent visual/browser QA completed through `tests/ui-smoke.py` using Playwright + system Edge
- Delivery/packaging follow-up:
  - added `npm run test:ui`
  - added `npm run verify`
  - added `README.md` covering overview, run steps, and verification commands
- Mainstream integration follow-up:
  - added `lightweight-charts` for interactive financial charting
  - added `technicalindicators` for EMA / RSI / MACD / ATR calculations
  - implemented a technical trade-plan panel with selection reasons, buy points, stop loss, targets, and invalidation rules
- Ranking integration follow-up:
  - added `technicalScore` / `technicalLabel`
  - blended factor score with technical setup quality using market-mode-sensitive weights
  - switched setup-based protection checks to use technical setup score instead of only base factor score
- Layout refactor follow-up:
  - compressed the left navigation rail
  - moved search/QMT/Feishu controls into a compact toolbar and collapsible control drawers
  - strengthened the chart + decision cards as the visual center
  - retained existing business logic and smoke-test coverage while changing information hierarchy
- Toolbar and screener follow-up:
  - moved analysis/import/QMT/sample actions into the input-row action strip
  - added automatic stock analysis on query input with graceful fallback behavior
  - added a real screener entry point for high-turnover bullish large-cap stocks
  - enabled screener items to be analyzed directly and added to the watchlist
- Placement follow-up:
  - the screener is now explicitly rendered in the `市场环境` module, matching the requested information architecture
- Usability follow-up:
  - the screener now shows seeded stock rows immediately instead of waiting for all technical-analysis enrichment to finish
  - adding a screener stock to the watchlist now gives immediate positive feedback and hydrates analysis in the background
- Technical-output follow-up:
  - screener cards now include technical metrics and explicit bullish-trend evidence, not just symbol/name/rank
- Live A-share analysis follow-up:
  - Eastmoney public search API and historical daily kline API are reachable from the local Node server
  - a server-side proxy is the right fit for this repo because it avoids browser CORS exposure and centralizes normalization
  - imported stock lists should be treated as code/name watchlists, not raw kline files, because daily data is now fetched automatically
  - support/resistance output is materially more useful when expressed as structured levels plus action labels, not just a single prose summary
- QMT integration follow-up:
  - the cleanest boundary for this repo is `Python xtquant bridge -> Node proxy -> browser`
  - QMT config should stay outside committed source via env vars or local `qmt.config.json`
  - front-end position loading should degrade gracefully when xtquant or local QMT config is unavailable
  - position diagnosis is more actionable when broker-side PnL tags and chart-side technical action labels are shown together
  - sorting holdings by priority score makes the panel useful as a work queue instead of a passive position list
