# SMC Desk

Personal Smart Money Concepts dashboard for XAUUSD and BTCUSD (15m bias + 5m entry).
Static site: everything runs in the browser, prices from Binance USDⓈ-M perpetual public API,
BTC option OI from Deribit public API. No server, no keys in the repo (Telegram token stays in the
phone's localStorage).

- `smc.js` — own SMC engine: swing (50) / internal (5) structure, BOS/CHoCH, order blocks,
  FVG, equal highs/lows, premium/discount, liquidity sweeps, and the checklist (`evaluate`).
- `app.js` — chart (TradingView lightweight-charts 4.1.3), overlay drawing, checklist panel,
  lot size, confirmations (funding, long/short, OI, option max pain), alerts (sound,
  browser notification, Telegram).
- `news.js` + `data/news.json` — USD economic calendar: news card, chart lines, and a pause 30 min
  around red news (60 min after Fed decisions). ForexFactory's feed has no CORS, so the GitHub
  Action `.github/workflows/news.yml` runs `tools/fetch_news.py` hourly and commits the JSON when it changes.
  Scheduled Actions stop after 60 days without repo activity: re-enable under Actions if the card says the data is old.

Run locally: `python -m http.server 8765` then open http://localhost:8765
Alerts only fire while the page is open. This is a study aid, not a signal service.
