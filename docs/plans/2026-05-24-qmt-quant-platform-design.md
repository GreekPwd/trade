# QMT Quant Platform Design

## Goal

Build a new standalone quant trading web platform under `qmt-quant-platform`, based on the miniQMT / xtquant integration model and reusing the current project's technical analysis strengths. The first version must work without QMT login, using mock account data and local strategy simulation, so the user can finish the website platform before logging into 国泰君弘君智 for real-device validation.

## Recommended Architecture

Use a small Node server as the web/API gateway, browser ES modules for the platform UI, and a Python bridge boundary for future QMT access. This keeps the first version easy to run on Windows while leaving the QMT connection isolated behind stable API contracts.

The project should not mutate the existing `trade` app. It should copy/reuse selected ideas from it: technical indicators, trade plan scoring, support/resistance, QMT config concepts, and deployment scripts style.

## Components

- `server.js`: static file server plus JSON APIs.
- `src/analysis/`: technical indicator calculations, trade plan, score, support/resistance.
- `src/strategy/`: strategy rules, signal generation, risk gate, paper order preview.
- `src/qmt/`: QMT config, connection status, mock account, bridge command schema.
- `src/web/`: browser UI state and rendering.
- `python/qmt_bridge.py`: future xtquant bridge entrypoint. For now it reports a clean `NOT_LOGGED_IN` / `MOCK_MODE` status if xtquant or login is unavailable.
- `tests/`: Node tests for analysis, strategy, qmt config, and server routes.

## First Platform Scope

The first version includes:

- Dashboard showing QMT status, mode, account summary, strategy state, and risk switch.
- Stock analysis workspace with built-in sample data and current technical plan logic.
- Strategy studio with preset strategies:
  - Trend follow: EMA10 > EMA20, RSI >= 55, MACD histogram improving.
  - Pullback entry: price near first support and trend not broken.
  - Risk-off: stop-loss or weak trend state blocks buys.
- Paper trading preview only. No real order submission.
- QMT setup panel prefilled with:
  - Install path: `D:\workspace\JHJZSP\JHJZSP`
  - Account type: `stock`
  - Mode: `mock`
- API health endpoint and QMT status endpoint.

## Data Flow

1. Browser loads `/api/bootstrap`.
2. Server returns QMT config, mock account, watchlist, sample candles, and strategy presets.
3. Browser renders dashboard and analysis.
4. Strategy engine evaluates selected symbol against technical plan and risk settings.
5. Paper order preview shows whether the action is allowed, blocked, or watch-only.
6. Later, when QMT login is available, `/api/qmt/*` can call `python/qmt_bridge.py` with xtquant.

## Safety Model

Real trading is off by default. The API must represent execution mode explicitly:

- `mock`: all order actions are simulated.
- `paper`: local order preview only.
- `live`: future mode, requires QMT connected and an explicit safety flag.

The first version should not implement real `place_order`; it should return `LIVE_TRADING_DISABLED` if called.

## Error Handling

- Missing QMT installation path returns `QMT_PATH_NOT_FOUND`.
- xtquant unavailable returns `XTQUANT_NOT_AVAILABLE`.
- Client not logged in returns `QMT_NOT_LOGGED_IN`.
- Real order attempts return `LIVE_TRADING_DISABLED`.
- Strategy blocks include a human-readable reason and machine-readable code.

## Testing

Use Node's built-in test runner. Cover:

- QMT config normalization with the user's install path.
- Mock status when QMT is not logged in.
- Technical plan output for sample candles.
- Strategy signal evaluation and risk blocking.
- Server health and bootstrap routes.

UI smoke can be added after the first platform shell is stable.
