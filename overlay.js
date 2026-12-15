/* SMC Desk — shared chart drawing: sessions/levels helpers, scene builder and the lightweight-charts primitive.
 * Used by the live dashboard (app.js) and the practice lab (lab.js). Exposes window.SMCDraw.
 *
 * The SMC drawings are a series primitive: the chart draws them itself, in the same frame as the candles,
 * so they stay glued to price while zooming / scrolling. A scene is built once per data update
 * (bar index + price); the renderer only converts it to pixels.
 */
(function (root) {
  'use strict';
  const FONT = '"Leelawadee UI","Segoe UI",sans-serif';
  const TH = 7 * 3600;
  const SEC = { '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400 }; // chart timeframes

  // ---------- New York clock (DST-safe; offsets are whole hours, so cache per hour) ----------
  const nyParts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', hourCycle: 'h23' });
  const nyCache = new Map();
  function ny(t) { // unix sec -> { h, wd, ymd } in New York
    const hk = Math.floor(t / 3600);
    let v = nyCache.get(hk);
    if (!v) {
      const p = Object.fromEntries(nyParts.formatToParts(new Date(hk * 3600e3)).map(x => [x.type, x.value]));
      v = { h: +p.hour % 24, wd: p.weekday, ymd: `${p.year}-${p.month}-${p.day}` };
      if (nyCache.size > 20000) nyCache.clear();
      nyCache.set(hk, v);
    }
    return v;
  }
  const tradingDay = t => ny(t + 7 * 3600).ymd; // forex day starts 17:00 New York
  const kzName = t => { const h = ny(t).h; return h >= 2 && h < 5 ? 'London' : h >= 7 && h < 10 ? 'New York' : null; };
  const inAsia = t => ny(t).h >= 20; // Asia range = 20:00-24:00 New York
  const goldClosedAt = t => { const { wd, h } = ny(t); return (wd === 'Fri' && h >= 17) || wd === 'Sat' || (wd === 'Sun' && h < 18); };

  function dailyLevels(bars) { // from 15m candles: previous day high/low + latest Asia high/low
    if (!bars || bars.length < 10) return [];
    const days = [];
    for (const b of bars) {
      const d = tradingDay(b.t);
      if (!days.length || days[days.length - 1].d !== d) days.push({ d, bars: [] });
      days[days.length - 1].bars.push(b);
    }
    const hi = a => a.reduce((x, y) => (y.h > x.h ? y : x)), lo = a => a.reduce((x, y) => (y.l < x.l ? y : x));
    const out = [], cur = days[days.length - 1].bars;
    if (days.length > 1) {
      const pv = days[days.length - 2].bars, H = hi(pv), L = lo(pv);
      out.push({ name: 'PDH', price: H.h, t: H.t, swept: cur.some(b => b.h > H.h) });
      out.push({ name: 'PDL', price: L.l, t: L.t, swept: cur.some(b => b.l < L.l) });
    }
    const asia = [];
    for (let i = bars.length - 1; i >= Math.max(0, bars.length - 200); i--) {
      if (inAsia(bars[i].t)) asia.unshift(bars[i]); else if (asia.length) break;
    }
    if (asia.length) {
      const end = asia[asia.length - 1].t, rest = bars.filter(b => b.t > end), H = hi(asia), L = lo(asia);
      out.push({ name: 'Asia H', price: H.h, t: H.t, swept: rest.some(b => b.h > H.h) });
      out.push({ name: 'Asia L', price: L.l, t: L.t, swept: rest.some(b => b.l < L.l) });
    }
    return out;
  }
  function idxOf(bars, t) { // first candle at or after time t
    let a = 0, b = bars.length - 1;
    while (a < b) { const m = (a + b) >> 1; if (bars[m].t < t) a = m + 1; else b = m; }
    return a;
  }

  /* Scene for one chart.
   * A     = analysis of the chart's timeframe (E.L for 5m, E.H for 15m, its own for 30m and up); its indexes start at bars[off]
   * E     = evaluate() result (for the 15m zones on a 5m chart)
   * bars  = the candles on the chart; hbars = the 15m candles E.H was computed on
   * L     = layer switches { htf, struct, ob, fvg, eq, pd, lvl, kz } */
  function sceneFor({ A, E, bars, hbars, off = 0, tf, L }) {
    const boxes = [], lines = [], marks = [], bands = [];
    // the candle that contains time t (on 30m and up a 15m time can fall inside a candle)
    const at = t => { const i = idxOf(bars, t); return i > 0 && bars[i].t > t ? i - 1 : i; };
    if (L.kz && tf !== '4h') { // a 4h candle is longer than a killzone
      let cur = null;
      bars.forEach((b, i) => {
        const n = kzName(b.t);
        if (!n) return;
        if (cur && cur.name === n && cur.i1 === i - 1) cur.i1 = i;
        else bands.push(cur = { name: n, i0: i, i1: i });
      });
    }
    // 15m zones on the 5m chart (dashed, faint): where the bias says to look
    if (tf === '5m' && L.htf && E && hbars) {
      const H = E.H, R = H.range;
      if (R.top != null && R.btm != null && hbars[Math.min(R.topIdx, R.btmIdx)]) {
        const i0 = at(hbars[Math.min(R.topIdx, R.btmIdx)].t), span = R.top - R.btm;
        boxes.push({ i0, top: R.top, bot: R.top - 0.05 * span, fill: 'rgba(228,0,70,.07)', stroke: 'rgba(255,90,140,.55)', dash: [6, 4], label: '15m Premium', pri: 4 });
        boxes.push({ i0, top: R.btm + 0.05 * span, bot: R.btm, fill: 'rgba(20,176,122,.07)', stroke: 'rgba(60,220,160,.55)', dash: [6, 4], label: '15m Discount', pri: 4 });
        lines.push({ i0, i1: null, p: H.eq, col: 'rgba(255,255,255,.6)', dash: [8, 5], text: '15m Equilibrium', at: 'right', pri: 3, lcol: '#e3e8f6' });
      }
      const hob = (list, n) => [1, -1].forEach(d => list.filter(o => o.dir === d && o.mitigated === null).slice(-n).forEach(o => {
        if (!hbars[o.idx]) return;
        boxes.push({ i0: at(hbars[o.idx].t), top: o.top, bot: o.bottom, fill: d === 1 ? 'rgba(20,176,122,.09)' : 'rgba(228,0,70,.09)', stroke: d === 1 ? 'rgba(60,220,160,.8)' : 'rgba(255,90,140,.8)', dash: [6, 4], label: '15m OB', left: true, pri: 3 });
      }));
      hob(H.swing.obs, 2); hob(H.internal.obs, 1);
    }
    // previous day high/low + Asia high/low (liquidity that often gets swept)
    if (L.lvl && hbars) dailyLevels(hbars).forEach(v => lines.push({
      i0: at(v.t), i1: null, p: v.price, col: v.swept ? 'rgba(180,170,230,.45)' : '#b9a6ff', dash: v.swept ? [2, 4] : [7, 3], width: 1.5,
      text: v.swept ? `${v.name} (กวาดแล้ว)` : v.name, at: 'right', pri: 3, lcol: v.swept ? '#8e98bd' : '#d9ccff',
    }));
    const R = A.range;
    if (L.pd && R.top != null && R.btm != null) {
      const i0 = Math.min(R.topIdx, R.btmIdx) + off, span = R.top - R.btm;
      boxes.push({ i0, top: R.top, bot: R.top - 0.05 * span, fill: 'rgba(228,0,70,.16)', label: 'Premium', pri: 5 });
      boxes.push({ i0, top: R.btm + 0.05 * span, bot: R.btm, fill: 'rgba(20,176,122,.16)', label: 'Discount', pri: 5 });
      lines.push({ i0, i1: null, p: A.eq, col: 'rgba(255,255,255,.4)', dash: [3, 4], text: 'Equilibrium', at: 'right', pri: 6, lcol: '#c9d3ee' });
      const bull = A.swing.trend === 1;
      marks.push({ i: R.topIdx + off, p: R.top, dy: -10, text: bull ? 'Weak High' : 'Strong High', col: '#ff8fae', pri: 1 });
      marks.push({ i: R.btmIdx + off, p: R.btm, dy: 11, text: bull ? 'Strong Low' : 'Weak Low', col: '#7ee2b8', pri: 1 });
    }
    if (L.ob) {
      const obs = (list, n, a, tag) => [1, -1].forEach(d => list.filter(o => o.dir === d && o.mitigated === null).slice(-n).forEach(o =>
        boxes.push({ i0: o.idx + off, top: o.top, bot: o.bottom, fill: d === 1 ? `rgba(20,176,122,${a})` : `rgba(228,0,70,${a})`, stroke: d === 1 ? 'rgba(20,176,122,.7)' : 'rgba(228,0,70,.7)', label: tag, left: true, pri: 4 })));
      obs(A.internal.obs, 3, 0.15, 'OB');
      obs(A.swing.obs, 2, 0.3, 'Swing OB');
    }
    if (L.fvg) A.fvg.filter(f => f.mitigated === null).slice(-6).forEach(f => boxes.push({ i0: f.idx + off, top: f.top, bot: f.bottom, fill: 'rgba(245,196,0,.18)', label: 'FVG', pri: 5 }));
    if (L.eq) A.eqs.slice(-4).forEach(e => { const c = e.type === 'EQH' ? '#ff8fae' : '#7ee2b8'; lines.push({ i0: e.from + off, i1: e.to + off, p: e.level, col: c, dash: [2, 3], text: e.type, pri: 3 }); });
    if (L.struct) {
      A.internal.events.slice(-6).forEach(e => lines.push({ i0: e.from + off, i1: e.to + off, p: e.level, col: e.dir === 1 ? '#2fd99a' : '#ff4f7f', dash: [4, 3], text: e.type, pri: 2 }));
      A.swing.events.slice(-6).forEach(e => lines.push({ i0: e.from + off, i1: e.to + off, p: e.level, col: e.dir === 1 ? '#2fd99a' : '#ff4f7f', dash: [], text: e.type, bold: true, pri: 0 }));
    }
    return { boxes, lines, marks, bands };
  }

  // sweep arrows for series.setMarkers: one per candle, newest 8 only
  function sweepMarkers(A, bars, off = 0) {
    const seen = new Set(), sw = [];
    for (let i = A.sweeps.length - 1; i >= 0 && sw.length < 8; i--) {
      const s = A.sweeps[i], j = s.idx + off;
      if (seen.has(j) || !bars[j]) continue;
      seen.add(j); sw.unshift({ s, j });
    }
    return sw.map(({ s, j }) => ({
      time: bars[j].t + TH, position: s.dir === 1 ? 'belowBar' : 'aboveBar',
      color: '#f5c400', shape: s.dir === 1 ? 'arrowUp' : 'arrowDown', text: 'sweep',
    }));
  }

  function attachOverlay(chart, series) {
    let scene = { boxes: [], lines: [], marks: [], bands: [] };
    const X = i => chart.timeScale().logicalToCoordinate(i), Y = p => series.priceToCoordinate(p);
    // a news time can fall between candles or after the last one: interpolate between whole bars
    const newsX = i => { const a = X(Math.floor(i)), b = X(Math.floor(i) + 1); return a == null ? null : b == null ? a : a + (b - a) * (i - Math.floor(i)); };
    function drawBoxes(ctx, pw, ph) {
      for (const s of scene.bands) {
        const a = X(s.i0), z = X(s.i1); // logical -> pixel only accepts whole bars, so pad half a bar by hand
        if (a == null || z == null || z < 0 || a > pw) continue;
        const half = s.i1 > s.i0 ? (z - a) / (s.i1 - s.i0) / 2 : 3;
        ctx.fillStyle = s.name === 'New York' ? 'rgba(110,140,255,.15)' : 'rgba(255,255,255,.07)';
        ctx.fillRect(a - half, 0, z - a + 2 * half, ph);
      }
      // news (scene.news, optional): a dashed vertical line at the release time, red = high impact, orange = medium
      for (const n of scene.news || []) {
        const x = newsX(n.i); if (x == null || x < 0 || x > pw) continue;
        ctx.strokeStyle = n.red ? 'rgba(255,79,127,.85)' : 'rgba(255,170,60,.6)'; ctx.lineWidth = n.red ? 1.5 : 1; ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, 22); ctx.lineTo(Math.round(x) + 0.5, ph); ctx.stroke(); ctx.setLineDash([]);
      }
      for (const b of scene.boxes) {
        const x0 = X(b.i0), y0 = Y(b.top), y1 = Y(b.bot);
        if (x0 == null || y0 == null || y1 == null || x0 > pw) continue;
        // i1 = optional last candle of the box (trade boxes); without it the box runs to the right edge
        const x1 = b.i1 == null ? pw : X(b.i1);
        if (x1 == null || x1 < 0) continue;
        const w = Math.max(x1 - x0, 3);
        ctx.fillStyle = b.fill; ctx.fillRect(x0, y0, w, y1 - y0);
        if (b.stroke) {
          ctx.strokeStyle = b.stroke; ctx.lineWidth = 1; ctx.setLineDash(b.dash || []);
          ctx.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, w, Math.round(y1 - y0));
          ctx.setLineDash([]);
        }
      }
    }
    function drawLinesAndLabels(ctx, pw, ph) {
      const labels = [];
      for (const l of scene.lines) {
        const x0 = X(l.i0), x1 = l.i1 == null ? pw : X(l.i1), y = Y(l.p);
        if (x0 == null || x1 == null || y == null || x1 < 0 || x0 > pw) continue;
        ctx.strokeStyle = l.col; ctx.lineWidth = l.width || (l.bold ? 2 : 1); ctx.setLineDash(l.dash);
        ctx.beginPath(); ctx.moveTo(x0, Math.round(y) + 0.5); ctx.lineTo(x1, Math.round(y) + 0.5); ctx.stroke();
        ctx.setLineDash([]);
        if (l.at === 'right') labels.push({ text: l.text, x: pw - 6, y: y - 9, align: 'right', col: l.lcol, pri: l.pri });
        else labels.push({ text: l.text, x: (Math.max(x0, 0) + Math.min(x1, pw)) / 2, y: y - 9, align: 'center', col: l.col, pri: l.pri, bold: l.bold });
      }
      for (const b of scene.boxes) {
        const x0 = X(b.i0), y0 = Y(b.top), y1 = Y(b.bot);
        if (!b.label || x0 == null || y0 == null || y1 == null || Math.abs(y1 - y0) < 11) continue;
        labels.push(b.left ? { text: b.label, x: Math.max(x0, 0) + 5, y: (y0 + y1) / 2, align: 'left', col: '#e9edf7', pri: b.pri }
          : { text: b.label, x: pw - 6, y: (y0 + y1) / 2, align: 'right', col: '#e9edf7', pri: b.pri });
      }
      for (const s of scene.bands) {
        const x0 = X(s.i0), x1 = X(s.i1);
        if (x0 != null && x1 != null && x1 - x0 > 30) labels.push({ text: s.name, x: (x0 + x1) / 2, y: 12, align: 'center', col: '#9fb2ee', pri: 7 });
      }
      for (const n of scene.news || []) {
        const x = newsX(n.i);
        if (x != null && x >= 0 && x <= pw) labels.push({ text: n.text, x, y: 30, align: 'center', col: n.red ? '#ff8fae' : '#ffc27a', pri: n.red ? 1 : 6, bold: n.red });
      }
      for (const m of scene.marks) {
        const x = X(m.i), y = Y(m.p);
        if (x != null && y != null) labels.push({ text: m.text, x: x + 4, y: y + m.dy, align: 'left', col: m.col, pri: m.pri });
      }
      // most important first; skip any label that would overlap another or fall off the plot
      ctx.textBaseline = 'middle';
      const placed = [];
      labels.sort((a, b) => a.pri - b.pri).forEach(l => {
        ctx.font = `${l.bold ? 700 : 600} ${l.bold ? 13 : 12}px ${FONT}`;
        const tw = ctx.measureText(l.text).width;
        const x0 = l.align === 'left' ? l.x : l.align === 'right' ? l.x - tw : l.x - tw / 2;
        const r = { a: x0 - 2, b: x0 + tw + 2, c: l.y - 8, d: l.y + 8 };
        if (r.a < 0 || r.b > pw || r.c < 0 || r.d > ph) return;
        if (placed.some(q => r.a < q.b && r.b > q.a && r.c < q.d && r.d > q.c)) return;
        placed.push(r);
        ctx.fillStyle = 'rgba(11,20,48,.72)'; ctx.fillRect(r.a, r.c + 1, r.b - r.a, r.d - r.c - 2);
        ctx.fillStyle = l.col; ctx.textAlign = l.align; ctx.fillText(l.text, l.x, l.y);
      });
    }
    const view = (z, fn) => ({
      zOrder: () => z,
      renderer: () => ({ draw: t => t.useMediaCoordinateSpace(({ context, mediaSize }) => { context.save(); fn(context, mediaSize.width, mediaSize.height); context.restore(); }) }),
    });
    const prim = {
      _req: null,
      _views: [view('bottom', drawBoxes), view('top', drawLinesAndLabels)],
      attached(p) { this._req = p.requestUpdate; },
      detached() { this._req = null; },
      paneViews() { return this._views; },
    };
    series.attachPrimitive(prim);
    return { set(s) { scene = s; if (prim._req) prim._req(); } };
  }

  // chart look shared by both charts
  const chartOptions = () => ({
    autoSize: true,
    layout: { background: { color: '#0b1430' }, textColor: '#c9d3ee', fontFamily: FONT, fontSize: 13 },
    grid: { vertLines: { color: '#14204a' }, horzLines: { color: '#14204a' } },
    rightPriceScale: { borderColor: '#26336a', scaleMargins: { top: 0.08, bottom: 0.08 } },
    timeScale: { borderColor: '#26336a', timeVisible: true, secondsVisible: false, rightOffset: 14 },
    crosshair: { mode: 0 },
  });
  const candleOptions = { upColor: '#14b07a', downColor: '#E40046', borderVisible: false, wickUpColor: '#14b07a', wickDownColor: '#E40046' };

  root.SMCDraw = { FONT, TH, SEC, ny, tradingDay, kzName, goldClosedAt, dailyLevels, idxOf, sceneFor, sweepMarkers, attachOverlay, chartOptions, candleOptions };
})(typeof self !== 'undefined' ? self : this);
