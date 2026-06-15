# Repo Quant Migration Summary

## Source Material

Course materials live under `repo/` (PDFs, note zips, and staged Python code folders).

Canonical Python reference: **`repo/课程代码-20260513/CASE-AI量化系统`**

Staged build-out:

1. **20260425** — Morning-brief research CLI (CASE-A~D): sector rotation, multi-factor, LangGraph report.
2. **20260429** — FastAPI CEO dashboard, live loop, strategy registry, dragon strategy, alert router.
3. **20260509** — Review layer: Brinson, trade normalization, walk-forward, strategy lifecycle.
4. **20260513** — ML probability strategy (`ml_prob`) on top of 60509.

See **`repo/README.md`** for a Chinese course guide and integration matrix.

## Implemented In Current Project (JS)

### Wave 1 — Strategy kernel

- `src/quant-strategy.js`: sector strength, rotation phase, factor scores, risk budget, morning dashboard.
- `POST /api/quant/dashboard`

### Wave 2 — Production control skeleton

- `src/live-state.js` → `temp/live_state.json`
- `src/strategy-registry.js` → routeable evaluators
- `src/risk-engine.js` → Kris-style gate (partial)
- Live console UI + `/api/live/*`, `/api/strategies`, `/api/strategy/evaluate`, `/api/risk/approve`

### Wave 3 — Full course registry + review + morning (current)

**Strategy registry (`src/strategy-registry.js`)** — ported from `lib/strategy_registry.py`:

- `macd_1d`, `ma20_hold`, `dual_ma_1d`, `rsi_reversal`, `boll_revert`, `bias_revert`
- `multi_factor_top`, `dragon_picker`, `dragon_momentum`, `turtle_donchian`, `grid_classic`
- `ml_prob` (JS logistic proxy; Python XGBoost remains in repo)

**Review modules** — ported from 60509/60513:

- `src/brinson.js` → `POST /api/review/brinson`
- `src/trade-record.js` → `POST /api/review/trade_record`
- `src/walk-forward.js` → `POST /api/review/walk_forward`
- `src/strategy-lifecycle.js` → `GET /api/review/lifecycle`, `POST /api/review/lifecycle/evaluate`
- Persisted at `temp/strategy_registry.json`

**Live pipeline**

- `src/alert-router.js` — tiered alerts on evaluate
- `recordLiveEvaluation()` — signals, events, dry-run orders
- `POST /api/live/evaluate` — strategy + risk + persist

**Morning brief**

- `POST /api/morning/brief` — wraps `buildQuantStrategyDashboard`
- UI tab **晨会简报**

**UI tabs**

- Live 控制 / 晨会简报 / 复盘归因

## Architecture

```text
market data / QMT / imported watchlist
  -> strategy registry (12 strategies)
  -> signal generation
  -> risk approval
  -> live state store (signals/events/orders)
  -> alerts / morning brief / review dashboard
  -> attribution + walk-forward + lifecycle
```

## Still Python-only (by design)

- LangGraph agents, MySQL CASE-A data plane, Gradio Charles chat, RAG/ChatPDF
- Real XGBoost/LightGBM training (`ml_strategy/`)
- miniQMT live order placement (bridge is query-only; dry-run default)

## Next Steps

1. Optional Python sidecar for real `ml_prob` XGBoost scores via HTTP.
2. Wire QMT positions into morning brief sector weights and Brinson real portfolio.
3. Extend Kris rules: ST blacklist, event keywords, concentration, macro gate.
4. Node scheduler for minute-level live loop (port of `live_loop.py`).

## 2026-06-15 Increment

- Extended `src/risk-engine.js` from a partial Kris gate into a configurable
  `riskPolicy`.
- Added live gates for force-clear buy blocking, symbol blacklist,
  ST/delisting names, max position count, single-symbol exposure, sector
  concentration, and blocked event keywords.
- Added `control.riskPolicy` defaults to `src/live-state.js`; `/api/live/control`
  can patch the policy without replacing the full control object.
- Passed stock context through `/api/live/evaluate` and frontend live evaluation
  so risk rules can use symbol name and sector.
