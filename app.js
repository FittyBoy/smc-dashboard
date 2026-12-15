/* SMC Desk — data, chart, overlay, checklist, alerts. Runs fully in the browser. */
{
  const API = 'https://fapi.binance.com';
  const TH = 7 * 3600; // chart axis shows Thai time
  const SYMS = {
    XAU: { sym: 'XAUUSDT', name: 'ทอง XAUUSD', short: 'ทอง', minBuf: 0.5, gold: true, perLot: () => 100 },
    BTC: { sym: 'BTCUSDT', name: 'BTCUSD', short: 'BTC', minBuf: 15, gold: false, perLot: () => +cfg.btcCs || 1 },
  };
  const CORE = ['15m', '5m', '1h']; // always loaded: the checklist needs them. 30m and 4h are for looking only, loaded when shown
  const LAYERS = ['htf', 'struct', 'ob', 'fvg', 'eq', 'pd', 'lvl', 'kz', 'sweep', 'news', 'oi'];
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const fmt = x => (x == null || isNaN(x) ? '-' : SMC.fmt(x));
  const ICON_OK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } },
  };
  const cfg = Object.assign({ risk: 100, acct: 'cent', btcCs: 1, sound: true, alertForming: false, newsDay: '', newsMode: 'window', tgToken: '', tgChat: '', tpMode: '1.5R', spr: {}, skipNY: false, mt5Tz: 0, dayMax: 300, dayN: 2, calcMode: 'r', scTarget: 100, scN: 2, scLot: 0.5, view: 'XAU', tf: '5m', layers: {}, off: {} }, store.get('smc.cfg', {}));
  LAYERS.forEach(l => { if (cfg.layers[l] === undefined) cfg.layers[l] = true; });
  const alerted = store.get('smc.alerted', {});
  // broker price = Binance price + offset (set in settings); the chart itself stays on Binance prices
  const adj = (k, p) => (p == null ? null : p + (+cfg.off[k] || 0));
  // broker spread in price ($), paid once a round trip: settings value, else a rough default until he types his own
  const SPR_DEF = { XAU: 0.3, BTC: 15 };
  const sprOf = k => { const v = parseFloat(cfg.spr[k]); return v >= 0 ? v : SPR_DEF[k]; };
  // lot so that stop distance + spread costs no more than the risk money
  const lotNum = (k, dist) => (dist > 0 ? Math.floor((+cfg.risk || 0) / ((dist + sprOf(k)) * SYMS[k].perLot()) * 100) / 100 : 0);
  function lotFor(k, dist) {
    const unit = cfg.acct === 'cent' ? 'USC' : 'USD';
    const lot = lotNum(k, dist);
    return lot >= 0.01
      ? `เสี่ยง ${esc(cfg.risk)} ${unit} เปิดได้ไม่เกิน <b>${lot.toFixed(2)} lot</b>`
      : `เงินเสี่ยง ${esc(cfg.risk)} ${unit} ไม่พอสำหรับ 0.01 lot ที่ SL นี้ <b>ข้ามไม้นี้</b>`;
  }
  const save = () => store.set('smc.cfg', cfg);

  const S = { data: { XAU: {}, BTC: {} }, ev: {}, err: {}, viewErr: {}, oi: {}, oiErr: '', conf: {}, lastSetLen: 0, firstT: 0, lastView: '' };

  // ---------- toasts (ok / info auto-hide, err stays until closed) ----------
  function toast(msg, type = 'info', sticky = type === 'err', action = null) {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `<p></p>${action ? '<button class="act"></button>' : ''}<button aria-label="ปิด"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
    el.querySelector('p').textContent = msg;
    const close = () => el.remove();
    el.querySelector('button[aria-label]').onclick = close;
    if (action) { const a = el.querySelector('.act'); a.textContent = action.label; a.onclick = () => { action.fn(); close(); }; }
    $('toasts').appendChild(el);
    while ($('toasts').children.length > 3) $('toasts').firstChild.remove();
    if (!sticky) setTimeout(close, type === 'alert' ? 12000 : 4000);
  }
  async function busy(btn, label, fn) {
    const old = btn.innerHTML;
    btn.disabled = true; btn.innerHTML = `<span class="spin"></span>${esc(label)}`;
    try { await fn(); } finally { btn.disabled = false; btn.innerHTML = old; }
  }

  // ---------- data ----------
  async function getJSON(url, who) {
    let r;
    try { r = await fetch(url); } catch (e) { throw new Error(`${who}: ติดต่อไม่ได้ (${e.message}) เช็คอินเทอร์เน็ต`); }
    if (!r.ok) {
      let msg = ''; try { msg = (await r.json()).msg || ''; } catch { }
      throw new Error(`${who} ตอบกลับ HTTP ${r.status}${msg ? ': ' + msg : ''}`);
    }
    return r.json();
  }
  async function klines(sym, tf, limit) {
    const k = await getJSON(`${API}/fapi/v1/klines?symbol=${sym}&interval=${tf}&limit=${limit}`, 'Binance');
    return k.map(x => ({ t: x[0] / 1000, o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[5], tb: +x[9] })); // tb = market-buy volume
  }
  function merge(arr, fresh) {
    for (const b of fresh) {
      const last = arr[arr.length - 1];
      if (last && b.t === last.t) arr[arr.length - 1] = b;
      else if (!last || b.t > last.t) arr.push(b);
    }
    if (arr.length > 1500) arr.splice(0, arr.length - 1500);
  }
  // TP rule. The engine's TP is the nearest liquidity; '1.5R' takes profit at 1.5 x the stop distance instead
  // (4-month backtest, same setups: win 16% -> 50%, -0.26R -> +0.25R a trade). The checklist's RR step still uses the liquidity target.
  function applyTp(E) {
    const P = E.plan;
    if (!P || P.tpLiq !== undefined) return E;
    P.tpLiq = P.tp; P.rrLiq = P.rr;
    if (cfg.tpMode === '1.5R') { P.tp = P.entry + P.dir * 1.5 * P.risk; P.rr = 1.5; }
    E.items.rr.val = `ถึง liquidity 1:${P.rrLiq.toFixed(1)}`;
    return E;
  }
  // fetch enough candles to cover the time since the last one (phone locked, timeframe not shown for a while), so no gap is left
  async function update(k, tf) {
    const d = S.data[k], sym = SYMS[k].sym, last = d[tf] && d[tf][d[tf].length - 1];
    const need = last ? Math.max(3, Math.ceil((Date.now() / 1000 - last.t) / SMCDraw.SEC[tf]) + 1) : Infinity;
    if (need >= 1000) d[tf] = await klines(sym, tf, 1000);
    else merge(d[tf], await klines(sym, tf, need));
  }
  // the timeframe on screen when the checklist does not already load it; its errors never touch the checklist
  async function loadView() {
    const k = cfg.view, tf = cfg.tf, id = k + tf;
    if (CORE.includes(tf)) return;
    try { await update(k, tf); S.viewErr[id] = null; }
    catch (e) {
      console.warn(id, e);
      if (S.viewErr[id] !== e.message && S.data[k][tf]) toast(`${SYMS[k].short} ${tf}: ${e.message}`, 'err');
      S.viewErr[id] = e.message;
    }
  }
  // open interest for the chart's symbol and timeframe: history (a snapshot at each candle boundary) + the live value
  async function loadOI() {
    if (!cfg.layers.oi) return;
    const k = cfg.view, tf = cfg.tf, sym = SYMS[k].sym, sec = SMCDraw.SEC[tf], now = Date.now() / 1000;
    const o = S.oi[k + tf] = S.oi[k + tf] || { pts: null, last: 0, at: 0, live: null };
    try {
      if (!o.pts || (now > o.last + sec + 20 && now - o.at > 30)) {
        o.at = now;
        const a = await getJSON(`${API}/futures/data/openInterestHist?symbol=${sym}&period=${tf}&limit=500`, 'Binance (OI)');
        // the value stamped T is the OI at time T = at the close of the candle that started at T - one candle
        o.pts = a.map(x => ({ t: x.timestamp / 1000 - sec, v: +x.sumOpenInterest }));
        o.last = a.length ? a[a.length - 1].timestamp / 1000 : now;
      }
      const L = await getJSON(`${API}/fapi/v1/openInterest?symbol=${sym}`, 'Binance (OI)');
      o.live = +L.openInterest;
      S.oiErr = '';
    } catch (e) {
      console.warn('oi', e);
      if (S.oiErr !== e.message) toast(`OI: ${e.message}`, 'err');
      S.oiErr = e.message;
    }
  }
  async function refresh(k) {
    const d = S.data[k];
    await Promise.all(CORE.map(tf => update(k, tf)));
    const live = d['5m'][d['5m'].length - 1];
    const E = applyTp(SMC.evaluate(d['15m'].slice(0, -1), d['5m'].slice(0, -1), { live, minBuffer: SYMS[k].minBuf }));
    E.H1 = SMC.analyze(d['1h'].slice(0, -1));
    E.h1 = E.H1.swing.trend;
    E.price = live.c;
    S.ev[k] = E;
    checkAlert(k, E);
  }

  // ---------- time rules ----------
  const nyHour = () => +new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date());
  const thaiNow = () => new Date(Date.now() + TH * 1000);
  function killzone() {
    const h = nyHour();
    if (h >= 2 && h < 5) return 'London';
    if (h >= 7 && h < 10) return 'New York';
    return null;
  }
  function goldClosed() { // gold market closed: Fri 17:00 → Sun 18:00 New York time
    const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date());
    const wd = p.find(x => x.type === 'weekday').value, h = +p.find(x => x.type === 'hour').value;
    return (wd === 'Fri' && h >= 17) || wd === 'Sat' || (wd === 'Sun' && h < 18);
  }
  // New York killzone: 4-month backtest, 15 setups there won 4 (27%), -0.45R a trade after spread, the worst time of day
  const NY_STAT = 'backtest 4 เดือน ช่วงนี้ชนะแค่ 4 ใน 15 ไม้';
  function nyEnd() { // Thai clock time the New York killzone ends (10:00 New York)
    const now = new Date(), left = ((10 - nyHour()) * 60 - now.getMinutes()) * 60e3;
    return new Date(now.getTime() + left + TH * 1000).toISOString().slice(11, 16);
  }
  function nyPause() {
    if (!cfg.skipNY || killzone() !== 'New York') return null;
    return { badge: 'พักช่วง NY', text: `ช่วง NY killzone ถึง ${nyEnd()} น. ตั้งค่าให้งดเข้าไว้ (${NY_STAT})` };
  }
  const weekend = () => { const d = thaiNow().getUTCDay(); return d === 0 || d === 6; };
  const todayTH = () => thaiNow().toISOString().slice(0, 10);
  const manualNews = () => cfg.newsDay === todayTH();
  // why trading is paused for news right now ('' = not paused): the manual "news day" switch, or the calendar
  // (newsMode 'window' = 30 min around a red USD event, 'day' = the whole forex day of one)
  function newsPause() {
    if (manualNews()) return { badge: 'วันข่าวแดง', text: 'วันนี้ตั้งเป็นวันข่าวแดงไว้ พักเทรดทั้งวัน' };
    const N = window.SMCNews; if (!N) return null;
    if (cfg.newsMode === 'day') {
      const e = N.today()[0];
      return e ? { badge: 'วันข่าวแดง', text: `วันนี้มีข่าวแดง ${N.label(e)} ${N.hm(e.t)} พักเทรดทั้งวัน (ตั้งค่าไว้)` } : null;
    }
    const e = N.block();
    return e ? { badge: 'ใกล้ข่าวแดง', text: `ใกล้ข่าว ${N.label(e)} ${N.hm(e.t)} งดเข้าไม้ใหม่ช่วง ${N.windowText(e)}` } : null;
  }

  // daily stop: losses / money lost today, from the journal (trades and quick results)
  function dayStop() {
    const J = window.SMCJournal; if (!J) return null;
    const t = J.today(), unit = cfg.acct === 'cent' ? 'USC' : 'USD', max = +cfg.dayMax || 0, n = +cfg.dayN || 0;
    if (max > 0 && t.pnl <= -max) return { badge: 'พอแล้ววันนี้', text: `วันนี้เสียไปแล้ว ${Math.abs(t.pnl).toLocaleString()} ${unit} ครบเพดาน ${max.toLocaleString()} ${unit} หยุดเทรดวันนี้ พรุ่งนี้ค่อยเริ่มใหม่` };
    if (n > 0 && t.losses >= n) return { badge: 'พอแล้ววันนี้', text: `วันนี้แพ้แล้ว ${t.losses} ไม้ ครบที่ตั้งไว้ ${n} ไม้ หยุดเทรดวันนี้ พรุ่งนี้ค่อยเริ่มใหม่` };
    return null;
  }
  function renderDay() {
    const J = window.SMCJournal; if (!J) return;
    const t = J.today(), unit = cfg.acct === 'cent' ? 'USC' : 'USD', max = +cfg.dayMax || 0, n = +cfg.dayN || 0, stop = dayStop();
    renderTiles(); // the market badges show the daily stop too
    $('dayStat').className = `badge ${stop ? 'blocked' : ''}`; $('dayStat').textContent = stop ? 'พอแล้ววันนี้' : 'เทรดต่อได้';
    $('dayPnl').textContent = `${t.pnl > 0 ? '+' : ''}${t.pnl.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${unit}`;
    $('dayPnl').className = `num ${t.pnl > 0 ? 'pos' : t.pnl < 0 ? 'neg' : ''}`;
    $('dayLoss').textContent = n > 0 ? `${t.losses}/${n} ไม้` : `${t.losses} ไม้`;
    const used = max > 0 ? Math.min(1, Math.max(0, -t.pnl) / max) : 0;
    $('dayBar').style.width = `${used * 100}%`; $('dayBar').parentElement.hidden = !(max > 0);
    $('dayRoom').textContent = !max ? 'ยังไม่ได้ตั้งเพดานเงิน (ตั้งค่า > คุมขาดทุนรายวัน)'
      : stop ? stop.text : `เสียได้อีก ${(max + Math.min(0, t.pnl)).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${unit} ก่อนถึงเพดาน ${max.toLocaleString()} ${unit}`;
  }

  // ---------- chart ----------
  const chart = LightweightCharts.createChart($('chart'), SMCDraw.chartOptions());
  const series = chart.addCandlestickSeries(SMCDraw.candleOptions);
  const overlay = SMCDraw.attachOverlay(chart, series);
  // OI: a line in the bottom fifth of the chart, on its own hidden scale; the candles move up to make room
  const oiFmt = v => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : v.toFixed(0));
  const oiSeries = chart.addLineSeries({ priceScaleId: 'oi', color: '#4cc9f0', lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: 'OI',
    crosshairMarkerVisible: false, priceFormat: { type: 'custom', formatter: oiFmt, minMove: 0.001 } });
  chart.priceScale('oi').applyOptions({ scaleMargins: { top: 0.8, bottom: 0.02 } });
  let oiKey = '', oiOn = null;
  let planLines = [], planKey = '', markKey = '';

  let viewA = { key: '', A: null };
  function analysisFor(k, tf, bars, E) {
    if (tf === '5m') return E.L;
    if (tf === '15m') return E.H;
    if (tf === '1h') return E.H1;
    const key = `${k}${tf}|${bars[0].t}|${bars[bars.length - 1].t}`; // closed candles only, so it changes once per candle
    if (viewA.key !== key) viewA = { key, A: SMC.analyze(bars.slice(0, -1)) };
    return viewA.A;
  }

  function render() {
    const k = cfg.view, tf = cfg.tf, bars = S.data[k][tf], E = S.ev[k];
    renderTiles();
    if (!bars || !E) {
      const err = (!E && S.err[k]) || S.viewErr[k + tf];
      $('chartLoad').hidden = false;
      $('chartLoad').classList.toggle('err', !!err);
      $('chartLoad').querySelector('.spin').hidden = !!err;
      $('chartMsg').textContent = err ? `ดึงราคาไม่ได้: ${err} (จะลองใหม่เองทุก 15 วินาที)` : 'กำลังโหลดราคาจาก Binance…';
      renderPanel(); // the checklist does not depend on the chart's timeframe
      return;
    }
    $('chartLoad').hidden = true;
    const viewKey = k + tf;
    const bar = b => ({ time: b.t + TH, open: b.o, high: b.h, low: b.l, close: b.c });
    const n = bars.length;
    if (viewKey !== S.lastView || n < S.lastSetLen || n > S.lastSetLen + 1 || bars[0].t !== S.firstT) {
      series.setData(bars.map(bar));
      if (viewKey !== S.lastView) {
        series.priceScale().applyOptions({ autoScale: true });   // a dragged price axis stops auto-fitting; refit on a new symbol/timeframe
        series.applyOptions({ priceFormat: { type: 'price', precision: k === 'XAU' ? 2 : 1, minMove: k === 'XAU' ? 0.01 : 0.1 } });
        chart.timeScale().setVisibleLogicalRange({ from: n - 150, to: n + 14 });
        S.lastView = viewKey;
      }
    } else {
      // live tick: only touch the last one or two candles, so zoom/scroll is never disturbed
      if (n === S.lastSetLen + 1) series.update(bar(bars[n - 2]));
      series.update(bar(bars[n - 1]));
    }
    S.lastSetLen = n; S.firstT = bars[0].t;
    const A = analysisFor(k, tf, bars, E);
    const marks = cfg.layers.sweep ? SMCDraw.sweepMarkers(A, bars) : [];
    const mk = JSON.stringify(marks);
    if (mk !== markKey) { series.setMarkers(marks); markKey = mk; }
    const P = E.plan, pk = P ? `${P.entry}|${P.sl}|${P.tp}` : '';
    if (pk !== planKey) {
      planLines.forEach(l => series.removePriceLine(l));
      planLines = [];
      if (P) {
        planLines.push(series.createPriceLine({ price: P.entry, color: '#ffffff', lineWidth: 1, lineStyle: 2, title: 'Entry' }));
        planLines.push(series.createPriceLine({ price: P.sl, color: '#ff4f7f', lineWidth: 1, lineStyle: 2, title: 'SL' }));
        if (P.tp != null) planLines.push(series.createPriceLine({ price: P.tp, color: '#2fd99a', lineWidth: 1, lineStyle: 2, title: 'TP' }));
      }
      planKey = pk;
    }
    $('layers').querySelector('[data-l=htf]').hidden = tf !== '5m';
    $('layers').querySelector('[data-l=kz]').hidden = tf === '4h';
    drawOI(k, tf, bars);
    const scene = SMCDraw.sceneFor({ A, E, bars, hbars: S.data[k]['15m'], tf, L: cfg.layers });
    if (cfg.layers.news && window.SMCNews) scene.news = window.SMCNews.marks(bars, tf);
    overlay.set(scene);
    renderPanel();
    if (window.SMCFoot) window.SMCFoot.sync();
  }


  function drawOI(k, tf, bars) {
    const on = !!cfg.layers.oi, o = S.oi[k + tf];
    if (on !== oiOn) { series.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: on ? 0.24 : 0.08 } }); oiOn = on; }
    const key = on && o && o.pts ? `${k}${tf}|${o.last}|${o.live}|${bars[bars.length - 1].t}` : 'off';
    if (key === oiKey) return;
    oiKey = key;
    if (key === 'off') { oiSeries.setData([]); return; }
    // only times that have a candle: an extra time would shift the bar indexes the SMC drawings are placed by
    const have = new Set(bars.map(x => x.t)), lastT = bars[bars.length - 1].t;
    const pts = o.pts.filter(p => p.t < lastT && have.has(p.t)).map(p => ({ time: p.t + TH, value: p.v }));
    if (o.live != null) pts.push({ time: lastT + TH, value: o.live });
    oiSeries.setData(pts);
  }

  // delta of the candle touching the order block, in the trade's direction. Backtest (4 months, TP 1.5R, after spread):
  // BTC 64% win +0.48R with delta in the direction vs 45% +0.00R for all; gold no better
  function deltaRow(k, E) {
    if (!E.items.ob.ok || !E.dir) return [];
    const name = 'Delta ตอนแตะ OB';
    if (!E.items.retest.ok) return [[name, null, 'รอราคาแตะ OB']];
    const b = S.data[k]['5m'][S.data[k]['5m'].length - 1];
    if (!(b && b.v > 0)) return [[name, null, '-']];
    const d = (2 * b.tb - b.v) / b.v * E.dir, pct = `${d > 0 ? '+' : '−'}${Math.abs(d * 100).toFixed(0)}%`;
    // gold: with spread counted, setups with delta in the direction did not do better (50% vs 59% win), so it is shown without a verdict
    if (SYMS[k].gold) return [[name, null, `${pct} ${d > 0 ? 'ตามทิศ' : 'สวนทิศ'} (ทองดูประกอบเฉยๆ)`]];
    return [[name, d > 0, `${d > 0 ? `${pct} ตามทิศ` : `${pct} สวนทิศ ระวัง`} (แท่งยังไม่ปิด)`]];
  }

  // ---------- panel ----------
  const NAMES = { bias: 'ทิศ 15m', zone: 'ราคาอยู่ฝั่งถูก/แพง', sweep: 'Sweep บน 5m', choch: 'CHoCH กลับตามทิศ (5m)', ob: 'Order Block (+FVG)', retest: 'ราคาแตะ OB', rr: 'RR อย่างน้อย 1:2' };
  function statusOf(k) {
    const E = S.ev[k];
    if (!E) return S.err[k] ? { cls: 'blocked', text: 'ดึงราคาไม่ได้' } : { cls: '', text: 'โหลด' };
    if (SYMS[k].gold && goldClosed()) return { cls: 'blocked', text: 'ตลาดปิด' };
    const np = newsPause(); if (np) return { cls: 'blocked', text: np.badge };
    const ds = dayStop(); if (ds) return { cls: 'blocked', text: ds.badge };
    const ny = nyPause(); if (ny) return { cls: 'blocked', text: ny.badge };
    if (E.ready) return { cls: 'ready', text: 'Setup ครบ' };
    if (E.forming) return { cls: 'forming', text: 'รอแตะ OB' };
    const n = Object.values(E.items).filter(v => v.ok).length;
    return { cls: '', text: `เฝ้าดู ${n}/7` };
  }
  function nextStep(k, E) {
    const it = E.items, buy = E.dir === 1;
    if (SYMS[k].gold && goldClosed()) return 'ตลาดทองปิด (เสาร์-อาทิตย์) เปิดอีกครั้งเช้าวันจันทร์';
    const np = newsPause(); if (np) return np.text;
    const ds = dayStop(); if (ds) return ds.text;
    const ny = nyPause(); if (ny) return ny.text;
    if (!it.bias.ok) return 'โครงสร้าง 15m ยังไม่ชัด รอก่อน';
    if (!it.zone.ok) return buy ? 'ขาขึ้น แต่ราคายังอยู่ฝั่งแพง รอให้ย่อลงมาฝั่งถูกก่อนหา buy' : 'ขาลง แต่ราคายังอยู่ฝั่งถูก รอให้เด้งขึ้นไปฝั่งแพงก่อนหา sell';
    if (!it.sweep.ok) return buy ? 'อยู่ฝั่งถูกแล้ว รอราคากวาด low บน 5m' : 'อยู่ฝั่งแพงแล้ว รอราคากวาด high บน 5m';
    if (!it.choch.ok) return buy ? 'มี sweep แล้ว รอ CHoCH ขึ้นบน 5m' : 'มี sweep แล้ว รอ CHoCH ลงบน 5m';
    if (!it.ob.ok) return 'มี CHoCH แล้ว รอ OB ที่ยังไม่ถูกแตะ';
    if (!it.retest.ok) return `รอราคาย้อนมาแตะ ${it.ob.val}`;
    if (!it.rr.ok) return `RR แค่ ${it.rr.val} ไม่ถึง 1:2 ข้ามไม้นี้`;
    return `Setup ${buy ? 'BUY' : 'SELL'} ครบ ดูกราฟยืนยันเอง แล้วตั้ง SL ก่อนกด`;
  }
  function renderTiles() {
    for (const k of Object.keys(SYMS)) {
      const E = S.ev[k], st = statusOf(k);
      $('p' + k).textContent = E ? fmt(E.price) : '-';
      const b = $('s' + k); b.className = `badge ${st.cls}`; b.textContent = st.text;
    }
  }
  function renderPanel() {
    const k = cfg.view, E = S.ev[k];
    if (!E) return;
    const st = statusOf(k);
    $('status').className = `badge ${st.cls}`; $('status').textContent = st.text;
    $('ckTitle').textContent = `Setup ${SYMS[k].name}`;
    $('next').textContent = nextStep(k, E);
    const warn = E.dir !== 0 && E.h1 !== 0 && E.h1 !== E.dir;
    const warns = [];
    const N = window.SMCNews, np = newsPause();
    if (N && !np) { const e = N.today().find(x => x.t > Date.now() / 1000); if (e) warns.push(`วันนี้มีข่าวแดง ${N.label(e)} ${N.hm(e.t)} (อีก ${N.until(e.t)}) งดเข้า ${N.windowText(e)}`); }
    if (warn) warns.push(`1H เป็น${E.h1 === 1 ? 'ขาขึ้น' : 'ขาลง'} สวนกับ 15m ระวัง ไม้นี้เสี่ยงกว่าปกติ`);
    const kz = killzone();
    if (kz === 'New York' && !nyPause()) warns.push(`ตอนนี้ช่วง NY killzone ถึง ${nyEnd()} น. ${NY_STAT} ระวังหรือรอให้พ้นช่วงก่อน`);
    $('warn').hidden = !warns.length;
    $('warn').textContent = warns.join(' และ ');
    const entries = Object.entries(E.items), n = entries.filter(([, v]) => v.ok).length;
    $('progBar').style.width = `${n / 7 * 100}%`;
    $('progTxt').textContent = `${n}/7`;
    const cur = entries.findIndex(([, v]) => !v.ok);
    $('check').innerHTML = entries.map(([key, v], i) =>
      `<li class="${v.ok ? 'ok' : ''} ${i === cur ? 'cur' : ''}"><b class="m">${v.ok ? ICON_OK : i + 1}</b><span>${NAMES[key]}</span><span class="v">${esc(v.val)}</span></li>`).join('');
    const info = [
      ['1H ทิศเดียวกับ 15m', E.h1 === E.dir && E.dir !== 0, E.h1 === 1 ? 'ขาขึ้น' : E.h1 === -1 ? 'ขาลง' : 'ไม่ชัด'],
      kz === 'New York' ? ['ช่วงเวลา', false, 'NY killzone สถิติแย่'] : ['ช่วงเวลา', kz ? true : null, kz ? `killzone ${kz}` : 'นอก killzone'],
      SYMS[k].gold ? ['ตลาดทองเปิด', !goldClosed(), goldClosed() ? 'ปิด' : 'เปิด'] : ['วันธรรมดา', !weekend(), weekend() ? 'เสาร์-อาทิตย์ ระวัง' : 'ปกติ'],
      ...deltaRow(k, E),
      ['ไม่ติดข่าวแดง', !np, np ? np.badge : !N || !N.loaded ? (N && N.error ? 'ดึงข่าวไม่ได้ เช็คเอง' : 'กำลังโหลด') : N.stale() ? 'ข้อมูลข่าวเก่า เช็คเอง'
        : (e => e ? `ถัดไป ${N.label(e)} อีก ${N.until(e.t)}` : 'สัปดาห์นี้ไม่มีแล้ว')(N.next())],
    ];
    $('info').innerHTML = info.map(([t, ok, v]) =>
      `<li class="${ok == null ? '' : ok ? 'ok' : 'bad'}"><b class="m">${ok == null ? '·' : ok ? ICON_OK : '!'}</b><span>${t}</span><span class="v">${esc(v)}</span></li>`).join('');
    renderDay();

    const P = E.plan;
    $('planCard').hidden = !P;
    if (P) {
      $('planSide').textContent = P.dir === 1 ? 'BUY' : 'SELL';
      $('planSide').className = `badge ${P.dir === 1 ? '' : 'ready'}`;
      $('plan').innerHTML = [
        ['Entry (ขอบ OB)', fmt(adj(k, P.entry)), ''], ['SL', fmt(adj(k, P.sl)), 'sl'], ['TP', fmt(adj(k, P.tp)), 'tp'],
        ['ระยะ SL', `$${fmt(P.risk)}`, ''], ['RR', `1:${P.rr.toFixed(1)}`, ''], cfg.tpMode === '1.5R' && P.tpLiq != null ? ['TP liquidity', fmt(adj(k, P.tpLiq)), ''] : ['TP ไกล', fmt(adj(k, P.tp2)), ''],
      ].map(([a, b, c]) => `<div class="${c}"><small>${a}</small><b>${b}</b></div>`).join('');
      const off = +cfg.off[k] || 0;
      $('planOff').textContent = off ? `ราคาโบรกแล้ว (Binance ${off > 0 ? '+' : ''}${off.toFixed(2)}) เส้นบนกราฟยังเป็นราคา Binance` : 'ราคา Binance ยังไม่ได้ตั้งส่วนต่างกับโบรก (ตั้งค่า > ราคาโบรก)';
      $('lot').innerHTML = lotFor(k, P.risk);
    }
    $('calcFill').hidden = !P;
    calc();
    const c = S.conf, rows = [];
    if (k === 'BTC') {
      rows.push(['Funding rate (8 ชม.)', c.funding != null ? `${(c.funding * 100).toFixed(4)}% ${c.funding > 0.0005 ? '(long แออัด)' : c.funding < -0.0003 ? '(short แออัด)' : '(ปกติ)'}` : '-']);
      rows.push(['Long/Short บัญชีรายย่อย', c.ls != null ? `${c.ls.toFixed(2)} ${c.ls > 2 ? '(คน long เยอะ)' : c.ls < 0.8 ? '(คน short เยอะ)' : ''}` : '-']);
      rows.push(['OI 1 ชม.', oiRead('BTC')]);
      if (c.opt) {
        rows.push([`Max pain (หมดอายุ ${c.opt.exp})`, fmt(c.opt.mp)]);
        rows.push(['Put ก้อนใหญ่', c.opt.puts.map(fmt).join(', ')]);
        rows.push(['Call ก้อนใหญ่', c.opt.calls.map(fmt).join(', ')]);
      }
    } else {
      rows.push(['DXY (มักสวนทางกับทอง)', '<a href="https://www.tradingview.com/chart/?symbol=TVC%3ADXY" target="_blank" rel="noopener">เปิดใน TradingView</a>']);
      rows.push(['OI 1 ชม.', oiRead('XAU')]);
      rows.push(['Funding XAUUSDT', c.xauFunding != null ? `${(c.xauFunding * 100).toFixed(4)}%` : '-']);
    }
    $('conf').innerHTML = rows.map(([a, b]) => `<span>${a}</span><span>${b}</span>`).join('');
  }

  // OI change over the last hour read with the price change over the same hour (the usual four cases)
  function oiRead(k) {
    const o = S.conf.oi && S.conf.oi[k], b = S.data[k]['5m'];
    if (!o || !b) return '-';
    const i = b.findIndex(x => x.t >= o.t0), p0 = i >= 0 ? b[i].o : null, p1 = b[b.length - 1].c;
    const d = o.chg, dp = p0 ? (p1 / p0 - 1) * 100 : 0, oiTxt = `${d > 0 ? '+' : ''}${d.toFixed(2)}%`;
    if (Math.abs(d) < 0.1) return `${oiTxt} ทรงตัว`;
    const up = dp >= 0.05, dn = dp <= -0.05;
    const why = !up && !dn ? (d > 0 ? 'ราคาทรงตัวแต่มีคนเปิดสัญญาเพิ่ม' : 'ราคาทรงตัว คนปิดสัญญาออก')
      : d > 0 ? (up ? 'ราคาขึ้น + เปิดสัญญาเพิ่ม = มีคนเปิด long ใหม่' : 'ราคาลง + เปิดสัญญาเพิ่ม = มีคนเปิด short ใหม่')
        : (up ? 'ราคาขึ้น + ปิดสัญญา = short โดนบีบปิด' : 'ราคาลง + ปิดสัญญา = long ยอมตัดขาดทุน');
    return `${oiTxt} · ${why}`;
  }

  // ---------- confirmations ----------
  async function loadConf() {
    try {
      const [pi, ls, oi, px, xoi] = await Promise.all([
        getJSON(`${API}/fapi/v1/premiumIndex?symbol=BTCUSDT`, 'Binance'),
        getJSON(`${API}/futures/data/globalLongShortAccountRatio?symbol=BTCUSDT&period=5m&limit=1`, 'Binance'),
        getJSON(`${API}/futures/data/openInterestHist?symbol=BTCUSDT&period=5m&limit=13`, 'Binance'),
        getJSON(`${API}/fapi/v1/premiumIndex?symbol=XAUUSDT`, 'Binance'),
        getJSON(`${API}/futures/data/openInterestHist?symbol=XAUUSDT&period=5m&limit=13`, 'Binance'),
      ]);
      const hour = a => ({ chg: (a[a.length - 1].sumOpenInterest / a[0].sumOpenInterest - 1) * 100, t0: a[0].timestamp / 1000 });
      S.conf.oi = { BTC: hour(oi), XAU: hour(xoi) };
      S.conf.funding = +pi.lastFundingRate;
      S.conf.ls = +ls[0].longShortRatio;
      S.conf.xauFunding = +px.lastFundingRate;
    } catch (e) { console.warn('conf', e); }
    renderPanel();
  }
  async function loadOptions() {
    try {
      const r = await getJSON('https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option', 'Deribit');
      const byExp = {};
      for (const x of r.result) {
        const [, exp, k, cp] = x.instrument_name.split('-');
        const s = (byExp[exp] = byExp[exp] || {});
        const a = (s[k] = s[k] || [0, 0]);
        a[cp === 'C' ? 0 : 1] += x.open_interest || 0;
      }
      const parse = e => new Date(Date.UTC(2000 + +e.slice(-2), 'JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC'.indexOf(e.slice(-5, -2)) / 3, +e.slice(0, -5), 8));
      const now = Date.now();
      const fri = Object.keys(byExp).filter(e => parse(e).getUTCDay() === 5 && parse(e) > now).sort((a, b) => parse(a) - parse(b))[0];
      if (!fri) return;
      const st = byExp[fri], ks = Object.keys(st).map(Number).sort((a, b) => a - b);
      let mp = null, best = Infinity;
      for (const s of ks) {
        let pay = 0;
        for (const k of ks) pay += st[k][0] * Math.max(0, s - k) + st[k][1] * Math.max(0, k - s);
        if (pay < best) { best = pay; mp = s; }
      }
      const top = i => ks.slice().sort((a, b) => st[b][i] - st[a][i]).slice(0, 3);
      S.conf.opt = { exp: fri, mp, calls: top(0), puts: top(1) };
    } catch (e) { console.warn('options', e); }
    renderPanel();
  }

  // ---------- alerts ----------
  let audio;
  function beep() {
    if (!cfg.sound) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.25, 0.5].forEach(t => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = 880; g.gain.value = 0.15;
        o.connect(g); g.connect(audio.destination);
        o.start(audio.currentTime + t); o.stop(audio.currentTime + t + 0.15);
      });
    } catch { }
  }
  async function telegram(text) {
    if (!cfg.tgToken) throw new Error('ยังไม่ได้ใส่ bot token');
    if (!cfg.tgChat) throw new Error('ยังไม่มี chat id กด "หา chat id" ก่อน');
    const body = new URLSearchParams({ chat_id: cfg.tgChat, text });
    let r;
    try { r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(cfg.tgToken)}/sendMessage`, { method: 'POST', body }); }
    catch (e) { throw new Error(`ติดต่อ Telegram ไม่ได้ (${e.message}) เน็ตนี้อาจบล็อก Telegram`); }
    if (!r.ok) {
      let d = ''; try { d = (await r.json()).description || ''; } catch { }
      throw new Error(`Telegram ตอบกลับ HTTP ${r.status}${d ? ': ' + d : ''}`);
    }
  }
  // the numbers to type into the trading app: lot for the risk money, and the scalp target price with what a stop-out costs
  function lotLines(k, P) {
    const unit = cfg.acct === 'cent' ? 'USC' : 'USD', lot = lotNum(k, P.risk), out = [];
    out.push(lot >= 0.01 ? `Lot ไม่เกิน ${lot.toFixed(2)} (เสี่ยง ${cfg.risk} ${unit} หักสเปรดแล้ว)` : `เสี่ยง ${cfg.risk} ${unit} ไม่พอ 0.01 lot ข้ามไม้นี้`);
    if (cfg.calcMode === 'scalp') {
      const n = Math.max(1, Math.round(+cfg.scN || 0)), per = +cfg.scLot || 0, lots = Math.round(n * per * 100) / 100, tgt = +cfg.scTarget || 0, v = SYMS[k].perLot(), spr = sprOf(k);
      if (lots > 0 && tgt > 0) {
        const tp = adj(k, P.entry) + P.dir * tgt / (lots * v), loss = (P.risk + spr) * lots * v;
        out.push(`Scalp ${n}×${per.toFixed(2)} lot: TP +${tgt} ที่ ${fmt(tp)} · โดน SL เสีย ${Math.round(loss).toLocaleString()} ${unit}`);
      }
    }
    return out.join('\n');
  }
  function checkAlert(k, E) {
    if (!E.key || (!E.ready && !(E.forming && cfg.alertForming))) return;
    if (newsPause() || dayStop() || nyPause() || (SYMS[k].gold && goldClosed())) return;
    const kind = E.ready ? 'ready' : 'forming';
    const id = `${k}:${kind}:${E.key}`;
    if (alerted[id]) return;
    alerted[id] = Date.now();
    for (const x in alerted) if (Date.now() - alerted[x] > 3 * 86400e3) delete alerted[x];
    store.set('smc.alerted', alerted);
    const P = E.plan, side = E.dir === 1 ? 'BUY' : 'SELL';
    const head = kind === 'ready' ? `${SYMS[k].name} setup ครบ (${side})` : `${SYMS[k].name} กำลังก่อตัว รอแตะ OB (${side})`;
    const body = P ? `Entry ~${fmt(adj(k, P.entry))}  SL ${fmt(adj(k, P.sl))}  TP ${fmt(adj(k, P.tp))}  RR 1:${P.rr.toFixed(1)}` : '';
    const time = thaiNow().toISOString().slice(11, 16);
    const text = `${kind === 'ready' ? '✅' : '⏳'} ${head}\n${body}${P ? `\n${lotLines(k, P)}` : ''}\n${E.items.ob.val}\nเวลา ${time} (ไทย) ดูกราฟยืนยันก่อนเข้า ตั้ง SL ทุกครั้ง`;
    beep(); toast(`${head}\n${body}`, 'alert');
    try { if ('Notification' in window && Notification.permission === 'granted') new Notification(head, { body, icon: 'icon.svg' }); } catch { }
    if (cfg.tgToken && cfg.tgChat) telegram(text).catch(e => toast(`ส่ง Telegram ไม่สำเร็จ: ${e.message}`, 'err'));
  }

  // ---------- manual lot calculator (broker prices) ----------
  // scalp mode: a fixed profit target with a fixed lot. Shows what one stop-out costs, counted in winning trades.
  function scalpCalc() {
    const k = cfg.view, e = parseFloat($('cEntry').value), sl = parseFloat($('cSl').value), unit = cfg.acct === 'cent' ? 'USC' : 'USD';
    const n = Math.max(1, Math.round(+cfg.scN || 0)), per = +cfg.scLot || 0, lots = Math.round(n * per * 100) / 100, tgt = +cfg.scTarget || 0;
    const v = SYMS[k].perLot(); // money per $1 move per 1 lot
    const box = $('calcLot');
    if (!(lots > 0) || !(tgt > 0)) { $('calcOut').innerHTML = ''; box.className = 'lot'; box.textContent = 'ใส่เป้ากำไร จำนวนไม้ และ lot ต่อไม้'; return; }
    if (!(e > 0) || !(sl > 0) || e === sl) {
      $('calcOut').innerHTML = ''; box.className = 'lot';
      box.innerHTML = `${n} ไม้ × ${per.toFixed(2)} = <b>${lots.toFixed(2)} lot</b> ราคาต้องวิ่ง <b>$${fmt(tgt / (lots * v))}</b> ถึงได้ +${esc(tgt)} ${unit} ใส่ Entry กับ SL เพื่อดูว่าถ้าโดน SL จะเสียเท่าไหร่`;
      return;
    }
    const buy = sl < e, d = Math.abs(e - sl), move = tgt / (lots * v), tp = buy ? e + move : e - move, spr = sprOf(k);
    // the spread is paid on every round trip: a win keeps target - cost, a loss costs the stop + cost
    const cost = spr * lots * v, net = tgt - cost, loss = d * lots * v + cost;
    if (net <= 0) {
      $('calcOut').innerHTML = ''; box.className = 'lot';
      box.innerHTML = `สเปรด $${fmt(spr)} ที่ ${lots.toFixed(2)} lot เสีย ${Math.round(cost).toLocaleString()} ${unit} ต่อรอบ <b>มากกว่าเป้า +${esc(tgt)}</b> ชนะก็ยังขาดทุน เพิ่มเป้าหรือลด lot`;
      return;
    }
    const wins = loss / net, need = loss / (loss + net);
    const maxLots = Math.floor(1.5 * tgt / (v * (d + 2.5 * spr)) * 100) / 100, maxPer = Math.floor(maxLots / n * 100) / 100; // loss ≤ 1.5 x net win
    $('calcOut').innerHTML = [['ฝั่ง', buy ? 'BUY' : 'SELL', ''], [`TP ที่ +${tgt}`, fmt(tp), 'tp'], ['ถ้าโดน SL', `−${Math.round(loss).toLocaleString()}`, 'sl'],
      ['สเปรดต่อรอบ', `−${Math.round(cost).toLocaleString()}`, ''], ['แพ้ 1 ไม้ = กำไร', `${wins.toFixed(1)} ไม้`, ''], ['ต้องชนะอย่างน้อย', `${Math.round(need * 100)}%`, ''],
      ['ชนะได้จริง', `+${Math.round(net).toLocaleString()}`, 'tp'], ['lot รวมไม่ควรเกิน', maxLots >= 0.01 ? maxLots.toFixed(2) : '-', ''], ['สเปรดที่ใช้', `$${fmt(spr)}`, '']]
      .map(([a, b, c]) => `<div class="${c}"><small>${a}</small><b>${b}</b></div>`).join('');
    const ok = wins <= 1.5;
    box.className = `lot${ok ? ' ok' : ''}`;
    box.innerHTML = ok
      ? `โดน SL เสีย ${Math.round(loss).toLocaleString()} ${unit} เท่ากับกำไร ${wins.toFixed(1)} ไม้ (หักสเปรดแล้ว) <b>ยอมรับได้</b>`
      : `โดน SL เสีย <b>${Math.round(loss).toLocaleString()} ${unit}</b> เท่ากับกำไร <b>${wins.toFixed(1)} ไม้</b> (หักสเปรดแล้ว) ต้องชนะ ${Math.round(need * 100)}% ขึ้นไปถึงจะไม่ขาดทุน `
        + (maxPer >= 0.01 ? `ลดเหลือ <b>${n} ไม้ × ${maxPer.toFixed(2)} lot</b> หรือตั้ง SL ให้ใกล้ขึ้น` : `SL ไกลเกินไปสำหรับเป้านี้ <b>ข้ามไม้นี้</b> หรือตั้ง SL ให้ใกล้ขึ้น`);
  }
  // how far price has to run for the scalp target, against the 4-month backtest (spread counted). The price move decides
  // the result whatever the lot size, so the advice is given in dollars of price
  function scalpHint(k) {
    const n = Math.max(1, Math.round(+cfg.scN || 0)), lots = n * (+cfg.scLot || 0), tgt = +cfg.scTarget || 0;
    if (!(lots > 0 && tgt > 0)) return '';
    const move = tgt / (lots * SYMS[k].perLot()), m = `$${fmt(move)}`;
    if (k === 'BTC' && move < 200) return `BTC: เป้านี้ราคาวิ่งแค่ ${m} backtest 4 เดือน 71 ไม้ (สเปรด $15) เป้าที่ราคาวิ่งต่ำกว่า $200 ขาดทุน เช่นวิ่ง $100 ชนะ 61% แต่ต้องชนะ 67% ถึงจะเสมอตัว ลองเป้าที่ราคาวิ่ง $200–300`;
    if (k === 'XAU' && move < 1) return `ทอง: เป้านี้ราคาวิ่งแค่ ${m} backtest 4 เดือน 37 ไม้ (สเปรด $0.30) เป้าที่วิ่งไม่ถึง $1 ขาดทุน เพราะสเปรดกินกำไรไปเยอะ ลองเป้าที่ราคาวิ่ง $2–3`;
    if (k === 'XAU' && move < 2) return `ทอง: เป้านี้ราคาวิ่ง ${m} backtest 4 เดือน วิ่ง $1 ได้เปรียบนิดเดียว ส่วนวิ่ง $3 ได้ผลดีกว่าชัด (ชนะ 78% ต้องได้ 66%)`;
    return '';
  }
  function calc() {
    const scalp = cfg.calcMode === 'scalp';
    $('scBox').hidden = !scalp; $('scNote').hidden = !scalp; $('scUnit').textContent = cfg.acct === 'cent' ? 'USC' : 'USD';
    if (scalp) {
      const h = scalpHint(cfg.view);
      $('scWarn').hidden = !h; $('scWarn').textContent = h ? `${h} ดูเป้าที่ดีที่สุดกับราคาล่าสุดได้ที่หน้าฝึก > แบบ Scalp` : '';
      return scalpCalc();
    }
    $('scWarn').hidden = true;
    $('calcLot').className = 'lot';
    const k = cfg.view, e = parseFloat($('cEntry').value), sl = parseFloat($('cSl').value);
    if (!(e > 0) || !(sl > 0) || e === sl) {
      $('calcOut').innerHTML = '';
      $('calcLot').innerHTML = 'ใส่ Entry กับ SL เป็นราคาในแอปโบรก';
      return;
    }
    const buy = sl < e, d = Math.abs(e - sl), tp = r => (buy ? e + r * d : e - r * d);
    $('calcOut').innerHTML = [['ฝั่ง', buy ? 'BUY' : 'SELL', ''], ['ระยะ SL', `$${fmt(d)}`, ''], ['TP ที่ 1:2', fmt(tp(2)), 'tp'], ['TP ที่ 1:3', fmt(tp(3)), 'tp']]
      .map(([a, b, c]) => `<div class="${c}"><small>${a}</small><b>${b}</b></div>`).join('');
    $('calcLot').innerHTML = lotFor(k, d);
  }

  const showView = () => { Promise.all([loadView(), loadOI()]).then(render); };

  // ---------- settings ----------
  function seg(id, get, set) {
    const el = $(id);
    const paint = () => [...el.children].forEach(x => x.classList.toggle('on', x.dataset.k === get()));
    el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; set(b.dataset.k); paint(); });
    paint();
  }
  function bindSettings() {
    const map = { risk: 'value', btcCs: 'value', tgToken: 'value', tgChat: 'value', sound: 'checked', alertForming: 'checked', skipNY: 'checked' };
    for (const [id, prop] of Object.entries(map)) {
      $(id)[prop] = cfg[id];
      $(id).addEventListener('change', () => { cfg[id] = typeof cfg[id] === 'string' ? $(id)[prop].trim() : $(id)[prop]; save(); renderPanel(); });
    }
    const riskHint = () => ($('riskHint').textContent = `หน่วย ${cfg.acct === 'cent' ? 'USC (100 USC = 1 USD)' : 'USD'} ใช้คำนวณ lot สูงสุดในการ์ดแผน`);
    seg('acctSeg', () => cfg.acct, v => { cfg.acct = v; save(); riskHint(); renderPanel(); });
    seg('tpSeg', () => cfg.tpMode, v => { cfg.tpMode = v; save(); S.lastSetLen = 0; tick(); });
    for (const k of Object.keys(SYMS)) {
      const el = $('spr' + k); el.value = sprOf(k);
      el.addEventListener('input', () => { cfg.spr[k] = el.value; save(); renderPanel(); });
    }
    ['dayMax', 'dayN'].forEach(id => { $(id).value = cfg[id]; $(id).addEventListener('input', () => { cfg[id] = $(id).value; save(); renderPanel(); }); });
    const quick = sign => {
      const v = parseFloat($('dayAmt').value);
      if (!(v > 0)) { $('dayAmt').focus(); return toast('ใส่จำนวนเงินของไม้ที่ปิดก่อน', 'err'); }
      window.SMCJournal.addQuick(sign * v, cfg.view); $('dayAmt').value = '';
      toast(`บันทึก${sign > 0 ? 'กำไร' : 'ขาดทุน'} ${v.toLocaleString()} ${cfg.acct === 'cent' ? 'USC' : 'USD'} แล้ว`, 'ok', false, { label: 'เลิกทำ', fn: () => window.SMCJournal.undoQuick() });
    };
    $('dayWin').addEventListener('click', () => quick(1)); $('dayLose').addEventListener('click', () => quick(-1));
    riskHint();
    $('newsDay').checked = manualNews();
    seg('newsMode', () => cfg.newsMode, v => { cfg.newsMode = v; save(); render(); });
    $('newsDay').addEventListener('change', () => { cfg.newsDay = $('newsDay').checked ? todayTH() : ''; save(); render(); });
    $('notifBtn').addEventListener('click', async () => {
      beep();
      if (!('Notification' in window)) return toast('เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน บน iPhone ต้องกด "เพิ่มไปยังหน้าจอโฮม" แล้วเปิดจากไอคอนก่อน', 'err');
      const p = await Notification.requestPermission();
      toast(p === 'granted' ? 'เปิดการแจ้งเตือนแล้ว' : 'เบราว์เซอร์ไม่อนุญาตให้แจ้งเตือน เปิดได้ในการตั้งค่าเว็บไซต์ของเบราว์เซอร์', p === 'granted' ? 'ok' : 'err');
    });
    let lock = null;
    $('wakeBtn').addEventListener('click', async () => {
      try {
        if (lock) { await lock.release(); lock = null; $('wakeBtn').textContent = 'เปิดจอค้างไว้'; return; }
        lock = await navigator.wakeLock.request('screen');
        $('wakeBtn').textContent = 'ปิดจอค้าง';
        toast('จอจะค้างไว้ตราบที่เปิดหน้านี้อยู่', 'ok');
        lock.addEventListener('release', () => { lock = null; $('wakeBtn').textContent = 'เปิดจอค้างไว้'; });
      } catch (e) { toast(`เปิดจอค้างไม่ได้: ${e.message || 'เบราว์เซอร์นี้ไม่รองรับ'}`, 'err'); }
    });
    $('tgFind').addEventListener('click', () => busy($('tgFind'), 'กำลังหา…', async () => {
      if (!cfg.tgToken) return toast('วาง bot token ก่อน', 'err');
      try {
        const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(cfg.tgToken)}/getUpdates`);
        const d = await r.json();
        if (!r.ok) return toast(`Telegram ตอบกลับ HTTP ${r.status}: ${d.description || ''} (เช็ค token)`, 'err');
        const ids = [...new Set((d.result || []).map(u => (u.message || u.channel_post || {}).chat?.id).filter(Boolean))];
        if (!ids.length) return toast('ยังไม่เจอข้อความ ส่งข้อความหา bot ก่อน แล้วกดใหม่', 'err');
        cfg.tgChat = String(ids[ids.length - 1]); $('tgChat').value = cfg.tgChat; save();
        toast('ได้ chat id แล้ว กด "ทดสอบส่ง" ต่อได้เลย', 'ok');
      } catch (e) { toast(`ติดต่อ Telegram ไม่ได้ (${e.message}) เน็ตนี้อาจบล็อก Telegram`, 'err'); }
    }));
    $('tgTest').addEventListener('click', () => busy($('tgTest'), 'กำลังส่ง…', async () => {
      try { await telegram('ทดสอบจาก SMC Desk ✅'); toast('ส่ง Telegram สำเร็จ', 'ok'); }
      catch (e) { toast(`ส่งไม่สำเร็จ: ${e.message}`, 'err'); }
    }));
    seg('symSeg', () => cfg.view, v => { if (v !== cfg.view) { $('cEntry').value = ''; $('cSl').value = ''; } cfg.view = v; save(); render(); showView(); });
    ['cEntry', 'cSl'].forEach(id => $(id).addEventListener('input', calc));
    ['scTarget', 'scN', 'scLot'].forEach(id => {
      $(id).value = cfg[id];
      $(id).addEventListener('input', () => { cfg[id] = $(id).value; save(); calc(); });
    });
    seg('calcMode', () => cfg.calcMode, v => { cfg.calcMode = v; save(); calc(); });
    const snapshot = k => { const E = S.ev[k]; return E ? Object.fromEntries(Object.entries(E.items).map(([c, v]) => [c, !!v.ok])) : {}; };
    $('planLog').addEventListener('click', () => {
      const k = cfg.view, P = S.ev[k]?.plan; if (!P || !window.SMCJournal) return;
      window.SMCJournal.newFrom({ sym: k, side: P.dir === 1 ? 'BUY' : 'SELL', entry: adj(k, P.entry), sl: adj(k, P.sl), tp: adj(k, P.tp), lot: lotNum(k, P.risk), checks: snapshot(k) });
    });
    $('calcLog').addEventListener('click', () => {
      const k = cfg.view, e = parseFloat($('cEntry').value), sl = parseFloat($('cSl').value);
      if (!window.SMCJournal) return;
      const ok = e > 0 && sl > 0 && e !== sl, buy = sl < e;
      if (cfg.calcMode === 'scalp') { // the scalp target and the lots he actually uses
        const lots = Math.round(Math.max(1, Math.round(+cfg.scN || 0)) * (+cfg.scLot || 0) * 100) / 100, move = lots > 0 ? (+cfg.scTarget || 0) / (lots * SYMS[k].perLot()) : 0;
        return window.SMCJournal.newFrom({ sym: k, side: ok ? (buy ? 'BUY' : 'SELL') : 'BUY', entry: ok ? e : null, sl: ok ? sl : null, tp: ok && move ? (buy ? e + move : e - move) : null, lot: lots || null, checks: snapshot(k) });
      }
      window.SMCJournal.newFrom({ sym: k, side: ok ? (buy ? 'BUY' : 'SELL') : 'BUY', entry: ok ? e : null, sl: ok ? sl : null, tp: ok ? (buy ? e + 2 * (e - sl) : e - 2 * (sl - e)) : null, lot: ok ? lotNum(k, Math.abs(e - sl)) : null, checks: snapshot(k) });
    });
    $('calcFill').addEventListener('click', () => {
      const P = S.ev[cfg.view]?.plan; if (!P) return;
      $('cEntry').value = adj(cfg.view, P.entry).toFixed(2); $('cSl').value = adj(cfg.view, P.sl).toFixed(2); calc();
    });
    for (const k of Object.keys(SYMS)) {
      const o = $('off' + k), bid = $('bid' + k);
      o.value = cfg.off[k] || 0;
      o.addEventListener('change', () => { cfg.off[k] = parseFloat(o.value) || 0; save(); renderPanel(); });
      bid.addEventListener('change', () => {
        const v = parseFloat(bid.value), live = S.ev[k]?.price;
        if (!(v > 0)) return;
        if (!live) return toast('ยังไม่มีราคา Binance รอโหลดก่อนแล้วลองใหม่', 'err');
        cfg.off[k] = Math.round((v - live) * 100) / 100; o.value = cfg.off[k]; bid.value = ''; save(); renderPanel();
        toast(`ตั้งส่วนต่าง${SYMS[k].short}เป็น ${cfg.off[k] > 0 ? '+' : ''}${cfg.off[k].toFixed(2)} แล้ว`, 'ok');
      });
    }
    seg('tfSeg', () => cfg.tf, v => { cfg.tf = v; save(); render(); showView(); });
    const paintLayers = () => [...$('layers').children].forEach(x => { x.classList.toggle('on', !!cfg.layers[x.dataset.l]); x.setAttribute('aria-pressed', !!cfg.layers[x.dataset.l]); });
    $('layers').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      cfg.layers[b.dataset.l] = !cfg.layers[b.dataset.l]; save(); paintLayers(); render();
      if (b.dataset.l === 'oi' && cfg.layers.oi) showView();
    });
    paintLayers();
  }

  // ---------- views ----------
  function route() {
    const set = location.hash === '#settings', jr = location.hash === '#journal', lab = location.hash === '#lab';
    $('viewDash').hidden = set || jr || lab; $('viewSet').hidden = !set; $('viewJournal').hidden = !jr; $('viewLab').hidden = !lab;
    $('setLink').classList.toggle('on', set); $('jrLink').classList.toggle('on', jr); $('labLink').classList.toggle('on', lab);
    if (set) {
      $('newsDay').checked = manualNews();
      for (const k of Object.keys(SYMS)) $('offHint' + k).textContent = `Binance ตอนนี้ ${S.ev[k] ? fmt(S.ev[k].price) : '-'}`;
    }
    else if (!jr && !lab) requestAnimationFrame(() => { render(); });
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);

  // ---------- loop ----------
  async function tick() {
    await Promise.all([loadView(), loadOI(), ...Object.keys(SYMS).map(async k => {
      try { await refresh(k); S.err[k] = null; }
      catch (e) {
        console.warn(k, e);
        if (S.err[k] !== e.message && S.ev[k]) toast(`${SYMS[k].short}: ${e.message}`, 'err');
        S.err[k] = e.message;
      }
    })]);
    render();
  }
  window.SMCDesk = { $, esc, fmt, toast, SYMS, NAMES, cfg, save, applyTp, sprOf, adj, lotNum, lotLines, renderPanel, bars: (k, tf) => S.data[k][tf], plan: k => S.ev[k]?.plan };
  bindSettings();
  if (window.SMCNews) window.SMCNews.onChange(() => { if (!$('viewDash').hidden) render(); });
  route();
  tick();
  loadConf(); loadOptions();
  setInterval(tick, 15000);
  setInterval(loadConf, 60000);
  setInterval(loadOptions, 30 * 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
}
