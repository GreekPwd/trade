# Task Plan

## Goal
Continue the current A-share trading system project and close the remaining functional gaps against the design/spec, starting with protective risk handling and clear no-trade guidance.

## Current Phase
- [x] Recover prior project context from existing design/spec and source files
- [x] Add failing tests for protective risk handling and weak-signal guidance
- [x] Implement model and UI changes to surface protection states clearly
- [x] Re-run tests and do a local verification pass
- [x] Add a setup-quality protection branch for defensive markets
- [x] Surface weak-setup stand-aside guidance in the candidate and risk panels
- [x] Re-run logic tests after final execution batch
- [x] Verify local HTTP serving for app shell and static assets
- [x] Complete browser-level smoke verification through local Playwright + system Edge
- [x] Add delivery scripts for UI verification and one-command validation
- [x] Add project README for run and verification guidance
- [x] Integrate mainstream charting and technical-analysis libraries
- [x] Add technical trade-plan logic for stock selection reasons, buy/sell levels, and risk control
- [x] Add chart-backed analysis panel and verify it in UI smoke tests
- [x] Feed technical setup quality back into candidate ranking and risk gating
- [x] Add arbitrary A-share stock lookup via free public API through local server proxy
- [x] Add stock watchlist import and real-stock technical analysis workflow
- [x] Add support/resistance level analysis and action guidance output
- [x] Add QMT position bridge, Node proxy endpoint, and portfolio panel skeleton
- [x] Refactor the workbench layout to focus the technical-analysis main screen and demote configuration noise
- [x] Compress stock-analysis actions into the inline query toolbar and add auto-analysis behavior
- [x] Add a market screener for high-turnover bullish large-cap A-shares with watchlist integration
- [x] Surface the screener explicitly inside the Market Environment page
- [x] Ensure user-triggered operations fetch latest available stock/screener data instead of reusing short cache
- [x] Redesign technical-page screener into a compact layout while preserving full indicator output on the Market Environment page

## Notes
- Repository is not a git worktree in the current folder.
- Existing app, logic module, and tests already cover the primary happy paths.
- Main gap found so far: invalid/weak risk scenarios still produce a misleading tradable position.
- This risk-handling gap is now fixed in model + UI.
- Defensive market mode now also blocks low-quality setups and recommends standing aside.
- The local Node server now serves `index.html`, CSS, JS modules, and hero asset over `http://127.0.0.1:5173/`.
- Codex IAB browser backend remains unavailable, but equivalent browser-level verification was completed via Playwright using the system Edge executable.
- Delivery polish is complete: `npm run test:ui` and `npm run verify` are available, and `README.md` documents run/verification flow.
- Technical-analysis enhancement is complete using `lightweight-charts` and `technicalindicators`, without migrating away from the current static architecture.
- Candidate ranking now reflects both factor score and technical setup quality, with stronger technical weighting in defensive markets.
- The local Node server now also proxies A-share search and daily kline data from a free public source.
- The technical analysis panel now supports user-entered A-share symbols, imported watchlists, support/resistance levels, and scenario-based action guidance.
- QMT positions can now be loaded through a Python bridge and pushed into the same analysis workflow.
- The technical-analysis page now uses a stronger information hierarchy: toolbar + primary chart canvas + right-side support rail.
- The technical toolbar now supports inline actions and auto-analysis, and the right rail now contains a real market screener list.
- The Market Environment page now also contains an explicit screener section instead of only relying on the technical-page side rail.
- User-triggered analysis and screener loading now pass a refresh flag through the browser client and Node handler to bypass the service cache.
- The technical side-rail screener is compact; the Market Environment screener remains the detailed technical-indicator view.
