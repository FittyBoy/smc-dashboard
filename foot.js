/* SMC Desk — footprint card: traded volume per price step inside each 5m candle, split into market buys and market sells.
 * Data: Binance aggTrades (public REST). `m` = the buyer was the resting order, so the trade was a market SELL.
 * Loads only while the card is open and on screen: first the live candle, then older candles one by one (newest first).
 * aggTrades costs 20 of the 2,400 request weight a minute, so requests are capped (MAX_REQ) to leave room for the rest of the page. */
{
  const API = 'https://fapi.binance.com', SEC = 300, MAX_REQ = 70, LIVE_EVERY = 4000, KEEP = 30;
  const BASE = { XAU: 0.5, BTC: 10 };            // smallest price step; grows when the candles on screen cover a wide range
  const MULT = [1, 2, 4, 10, 20, 40, 100], MAX_ROWS = 38;
  const ROW = 18, HEAD = 22, FOOT = 40, AXIS = 62, MIN_COL = 98;
  const D = window.SMCDesk, { $, cfg, SYMS, toast } = D;
  const FONT = window.SMCDraw.FONT;
  const st = {};                                 // per symbol: { cols: Map(candle time -> col), live, job }
  const sent = [];                               // request times in the last minute
  let running = false, err = '', pauseTo = 0, waiting = false;

  const state = k => (st[k] = st[k] || { cols: new Map(), live: null, job: null });
  const bars = () => D.bars(cfg.view, '5m') || [];
  const active = () => !!cfg.fp && !document.hidden && !$('viewDash').hidden;
  const colCount = () => Math.max(2, Math.min(8, Math.floor(($('fpWrap').clientWidth - AXIS) / MIN_COL)));
  const wanted = () => bars().slice(-colCount()).map(b => b.t);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const newCol = t => ({ t, rows: new Map(), buy: 0, sell: 0, done: false });

  function add(col, x, base) {
    const i = Math.floor(+x.p / base + 1e-7), q = +x.q;
    let r = col.rows.get(i); if (!r) col.rows.set(i, r = [0, 0]); // [market sells, market buys]
    if (x.m) { r[0] += q; col.sell += q; } else { r[1] += q; col.buy += q; }
  }

  // ---------- data ----------
  async function trades(k, q) {
    const now = Date.now();
    while (sent.length && now - sent[0] > 60000) sent.shift();
    if (sent.length >= MAX_REQ) { waiting = true; return null; }
    waiting = false; sent.push(now);
    let r;
    try { r = await fetch(`${API}/fapi/v1/aggTrades?symbol=${SYMS[k].sym}&limit=1000&${q}`); }
    catch (e) { throw new Error(`ติดต่อ Binance ไม่ได้ (${e.message})`); }
    if (r.status === 429 || r.status === 418) { pauseTo = Date.now() + 60000; throw new Error(`Binance ให้พักการดึงข้อมูล (HTTP ${r.status}) จะลองใหม่ใน 1 นาที`); }
    if (!r.ok) { let m = ''; try { m = (await r.json()).msg || ''; } catch { } throw new Error(`Binance ตอบกลับ HTTP ${r.status}${m ? ': ' + m : ''}`); }
    return r.json();
  }
  // follows the market from the start of the current candle, by trade id, so nothing is counted twice or skipped
  async function stepLive(k, s) {
    let L = s.live;
    if (L && Date.now() - L.at > 90000) { // phone was locked or another symbol was shown: start again, the older-candle loader fills the hole
      const c = s.cols.get(L.cur); if (c && !c.done) s.cols.delete(L.cur);
      L = s.live = null;
    }
    if (!L) { const t0 = bars()[bars().length - 1].t; L = { t0, cur: t0, id: null, at: 0, behind: true }; s.cols.delete(t0); }
    const a = await trades(k, L.id ? `fromId=${L.id}` : `startTime=${L.t0 * 1000}&endTime=${(L.t0 + 3500) * 1000}`);
    if (!a) return;
    s.live = L; L.at = Date.now();
    for (const x of a) {
      const t = Math.floor(x.T / 1000 / SEC) * SEC;
      if (t > L.cur) { const c = s.cols.get(L.cur); if (c) c.done = true; L.cur = t; }
      let c = s.cols.get(t); if (!c) s.cols.set(t, c = newCol(t));
      add(c, x, BASE[k]);
    }
    if (a.length) L.id = a[a.length - 1].a + 1;
    L.behind = a.length === 1000;
  }
  async function stepOld(k, s, t) {
    let J = s.job;
    if (!J || J.t !== t) J = { t, id: null, col: newCol(t) };
    const a = await trades(k, J.id ? `fromId=${J.id}` : `startTime=${t * 1000}&endTime=${(t + SEC) * 1000 - 1}`);
    if (!a) return;
    s.job = J; s.cols.set(t, J.col);
    const end = (t + SEC) * 1000;
    for (const x of a) if (x.T < end) add(J.col, x, BASE[k]);
    if (a.length) J.id = a[a.length - 1].a + 1;
    if (a.length < 1000 || a[a.length - 1].T >= end) { J.col.done = true; s.job = null; }
  }
  async function loop() {
    if (running) return;
    running = true;
    try {
      while (active()) {
        if (!bars().length || Date.now() < pauseTo) { draw(); await sleep(1000); continue; }
        const k = cfg.view, s = state(k), L = s.live;
        try {
          const old = L && wanted().reverse().find(t => t < L.t0 && !(s.cols.get(t) || {}).done);
          if (!L || L.behind || Date.now() - L.at > LIVE_EVERY) await stepLive(k, s);
          else if (old) await stepOld(k, s, old);
          else { await sleep(500); continue; }
          err = '';
          for (const t of [...s.cols.keys()].sort((a, b) => a - b).slice(0, -KEEP)) s.cols.delete(t);
        } catch (e) {
          console.warn('footprint', e);
          if (err !== e.message) toast(`Footprint: ${e.message}`, 'err');
          err = e.message;
          draw(); await sleep(5000); continue;
        }
        draw();
        if (waiting) await sleep(1000);
      }
    } finally { running = false; }
  }

  // ---------- drawing ----------
  const num = v => (v >= 10000 ? `${(v / 1000).toFixed(0)}k` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v >= 10 ? v.toFixed(0) : v >= 0.05 ? v.toFixed(1) : v > 0 ? '·' : '');
  const signed = v => `${v < 0 ? '−' : '+'}${num(Math.abs(v)) || 0}`;

  function draw() {
    if (!cfg.fp) return;
    const k = cfg.view, s = state(k), all = bars(), n = colCount(), view = all.slice(-n);
    const isLive = t => s.live && t === s.live.cur;
    const ok = c => c && (c.done || (isLive(c.t) && !s.live.behind));
    const loaded = view.filter(b => ok(s.cols.get(b.t))).length;
    $('fpLoad').hidden = loaded > 0;
    $('fpLoad').classList.toggle('err', !!err);
    $('fpLoad').querySelector('.spin').hidden = !!err;
    $('fpMsg').textContent = err ? `${err} (จะลองใหม่เอง)` : 'กำลังโหลดรายการซื้อขายจาก Binance…';
    $('fpStat').textContent = err ? 'ดึงข้อมูลไม่ได้ กำลังลองใหม่' : loaded < view.length ? `โหลดแล้ว ${loaded}/${view.length} แท่ง${waiting ? ' (รอโควตา Binance)' : ''}` : 'สด';
    if (!loaded) { $('fpNote').textContent = ''; return; }

    const hi = Math.max(...view.map(b => b.h)), lo = Math.min(...view.map(b => b.l));
    const mult = MULT.find(m => (hi - lo) / (BASE[k] * m) <= MAX_ROWS - 2) || 200, step = BASE[k] * mult;
    const top = Math.floor(hi / step + 1e-7), bot = Math.floor(lo / step + 1e-7), rows = top - bot + 1;
    const cv = $('fpCv'), W = $('fpWrap').clientWidth, H = HEAD + rows * ROW + FOOT, dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.height = `${H}px`; }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); g.textBaseline = 'middle';
    const cw = (W - AXIS) / view.length, yOf = p => HEAD + (top + 1 - p / step) * ROW;
    const txt = (t, x, y, col, al = 'center', w = 400, size = 12) => { g.font = `${w} ${size}px ${FONT}`; g.fillStyle = col; g.textAlign = al; g.fillText(t, x, y); };

    // price axis: every second row
    for (let i = top; i >= bot; i--) {
      const y = HEAD + (top - i) * ROW;
      if ((top - i) % 2 === 0) { g.fillStyle = 'rgba(255,255,255,.025)'; g.fillRect(0, y, W, ROW); txt((i * step).toFixed(step % 1 ? 1 : 0), W - 6, y + ROW / 2, '#9fabd0', 'right'); }
    }
    const agg = view.map(b => { // merge the stored steps into the rows on screen
      const c = s.cols.get(b.t); if (!c) return null;
      const m = new Map();
      for (const [i, [a, z]] of c.rows) { const j = Math.floor(i / mult), r = m.get(j) || [0, 0]; r[0] += a; r[1] += z; m.set(j, r); }
      return m;
    });
    const max = Math.max(1e-9, ...agg.flatMap((m, i) => (m && ok(s.cols.get(view[i].t)) ? [...m.values()].flat() : [])));
    view.forEach((b, vi) => {
      const x0 = vi * cw, c = s.cols.get(b.t), ready = ok(c), m = agg[vi], mid = x0 + 10 + (cw - 14) / 2, half = (cw - 14) / 2;
      const up = b.c >= b.o, col = up ? '#14b07a' : '#E40046';
      g.fillStyle = 'rgba(38,51,106,.8)'; g.fillRect(Math.round(x0 + cw) - 1, 0, 1, H);
      txt(new Date((b.t + window.SMCDraw.TH) * 1000).toISOString().slice(11, 16) + (vi === view.length - 1 ? ' สด' : ''), x0 + cw / 2, HEAD / 2, '#c9d3ee', 'center', 600);
      // the candle itself, thin, on the left of its column
      g.fillStyle = col; g.fillRect(x0 + 5, yOf(b.h), 1, Math.max(1, yOf(b.l) - yOf(b.h)));
      g.fillRect(x0 + 3, yOf(Math.max(b.o, b.c)), 5, Math.max(1, Math.abs(yOf(b.o) - yOf(b.c))));
      if (!ready) { txt('กำลังโหลด', x0 + cw / 2, HEAD + rows * ROW / 2, '#9fabd0'); return; }
      const vals = [...m.entries()], poc = vals.reduce((a, r) => (r[1][0] + r[1][1] > a[1][0] + a[1][1] ? r : a), vals[0] || [0, [0, 0]])[0];
      const avg = (c.buy + c.sell) / Math.max(1, vals.length * 2);
      for (const [i, [sell, buy]] of vals) {
        const y = HEAD + (top - i) * ROW;
        if (i > top || i < bot) continue;
        g.fillStyle = `rgba(228,0,70,${0.06 + 0.6 * sell / max})`; g.fillRect(mid - half, y + 1, half - 1, ROW - 2);
        g.fillStyle = `rgba(20,176,122,${0.06 + 0.6 * buy / max})`; g.fillRect(mid + 1, y + 1, half - 1, ROW - 2);
        // imbalance = 3x the opposite side one step away on the diagonal (where market orders really met), ignoring tiny rows and the candle's edges
        const sBig = sell >= avg && m.has(i + 1) && sell >= 3 * m.get(i + 1)[1], bBig = buy >= avg && m.has(i - 1) && buy >= 3 * m.get(i - 1)[0];
        txt(num(sell), mid - 5, y + ROW / 2 + 1, sBig ? '#ffd84d' : '#e9edf7', 'right', sBig ? 700 : 400);
        txt(num(buy), mid + 5, y + ROW / 2 + 1, bBig ? '#ffd84d' : '#e9edf7', 'left', bBig ? 700 : 400);
        if (i === poc) { g.strokeStyle = '#fff'; g.lineWidth = 1; g.strokeRect(mid - half + 0.5, y + 1.5, half * 2 - 1, ROW - 3); }
      }
      const d = c.buy - c.sell, fy = HEAD + rows * ROW;
      txt(`Δ ${signed(d)}`, x0 + cw / 2, fy + 12, d >= 0 ? '#2fd99a' : '#ff7a9e', 'center', 700, 13);
      txt(`รวม ${num(c.buy + c.sell)}`, x0 + cw / 2, fy + 29, '#9fabd0');
    });
    // entry / SL of the current plan, to see who is active at the order block
    const P = D.plan(k);
    if (P) [['Entry', P.entry, '#ffffff'], ['SL', P.sl, '#ff4f7f']].forEach(([t, p, c]) => {
      const y = Math.round(yOf(p)) + 0.5;
      if (y < HEAD || y > HEAD + rows * ROW) return;
      g.strokeStyle = c; g.lineWidth = 1; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(0, y); g.lineTo(W - AXIS, y); g.stroke(); g.setLineDash([]);
      g.fillStyle = '#0b1430'; g.fillRect(W - AXIS + 1, y - 8, AXIS - 1, 16); txt(t, W - 6, y, c, 'right', 700);
    });
    note(k, s, view);
  }

  // one plain sentence about the last closed candle
  function note(k, s, view) {
    const b = view[view.length - 2], c = b && s.cols.get(b.t);
    if (!c || !c.done) { $('fpNote').textContent = ''; return; }
    const v = c.buy + c.sell, d = c.buy - c.sell, pct = v ? Math.abs(d) / v * 100 : 0, up = b.c > b.o;
    let t;
    if (pct < 5) t = 'แรงซื้อกับแรงขายใกล้เคียงกัน ยังไม่มีฝั่งไหนนำ';
    else if (d > 0) t = up ? 'คนไล่ซื้อมากกว่า และราคาขึ้นตาม' : 'คนไล่ซื้อมากกว่า แต่ราคาไม่ขึ้น อาจมีคนตั้งขายรับไว้ (absorption)';
    else t = !up ? 'คนไล่ขายมากกว่า และราคาลงตาม' : 'คนไล่ขายมากกว่า แต่ราคาไม่ลง อาจมีคนตั้งซื้อรับไว้ (absorption)';
    $('fpNote').textContent = `แท่งที่เพิ่งปิด: ${t} (Δ ${signed(d)} = ${pct.toFixed(0)}% ของทั้งแท่ง)`;
  }

  // ---------- open / close ----------
  function paint() {
    $('fpBody').hidden = !cfg.fp;
    $('fpBtn').textContent = cfg.fp ? 'ปิด' : 'เปิดดู';
    $('fpBtn').setAttribute('aria-expanded', !!cfg.fp);
    $('fpStat').hidden = !cfg.fp;
    $('fpUnit').textContent = cfg.view === 'XAU' ? 'ออนซ์' : 'BTC';
  }
  function sync() { paint(); if (active()) { draw(); loop(); } } // called by the dashboard after every render
  $('fpBtn').addEventListener('click', () => { cfg.fp = !cfg.fp; D.save(); sync(); });
  document.addEventListener('visibilitychange', sync);
  new ResizeObserver(() => { if (active()) draw(); }).observe($('fpWrap'));
  window.SMCFoot = { sync, state };
  sync();
}
