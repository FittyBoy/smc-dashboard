# SMC Desk

Personal Smart Money Concepts dashboard for XAUUSD and BTCUSD (15m bias + 5m entry).
Static site: everything runs in the browser, prices from Binance USDⓈ-M perpetual public API,
BTC option OI from Deribit public API. No server, no keys in the repo (Telegram token stays in the
phone's localStorage).

- `smc.js` — own SMC engine: swing (50) / internal (5) structure, BOS/CHoCH, order blocks,
  FVG, equal highs/lows, premium/discount, liquidity sweeps, and the checklist (`evaluate`).
- `app.js` — chart (TradingView lightweight-charts 4.1.3; 4h / 1h / 30m are for looking only, the checklist
  and alerts always use 15m + 5m), overlay drawing, checklist panel,
  lot size, OI line under the candles (openInterestHist per timeframe + live openInterest),
  confirmations (funding, long/short, OI with price, option max pain), alerts (sound,
  browser notification, Telegram).
  TP rule (1.5R or liquidity), broker spread (counted in lot sizes and the backtest), daily loss stop,
  New York killzone warning / optional pause, scalp calculator with a price-move hint.
- `foot.js` — footprint card (5m): market buys / sells per price step from Binance aggTrades, loaded only while
  the card is open, at most 70 requests a minute. Not part of the checklist.
- `journal.js` — trade journal in localStorage; imports closed positions from an MT5 HTML report
  (desktop MT5: History > Report > HTML, UTF-16), results by time of day.
- `lab.js` — backtest (R or scalp money view, NY / delta filters, time stop, scalp target table) and replay.
- `news.js` + `data/news.json` — USD economic calendar: news card, chart lines, and a pause 30 min
  around red news (60 min after Fed decisions). ForexFactory's feed has no CORS, so the GitHub
  Action `.github/workflows/news.yml` runs `tools/fetch_news.py` hourly and commits the JSON when it changes.
  Scheduled Actions stop after 60 days without repo activity: re-enable under Actions if the card says the data is old.

Run locally: `python -m http.server 8765` then open http://localhost:8765
Alerts only fire while the page is open. This is a study aid, not a signal service.
