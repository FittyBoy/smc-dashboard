/* SMC Desk — data, chart, overlay, checklist, alerts. Runs fully in the browser. */
{
  const API = 'https://fapi.binance.com';
  const TH = 7 * 3600; // chart axis shows Thai time
  const SYMS = {
    XAU: { sym: 'XAUUSDT', name: 'ทอง XAUUSD', minBuf: 0.5, gold: true, perLot: () => 100 },
    BTC: { sym: 'BTCUSDT', name: 'BTCUSD', minBuf: 15, gold: false, perLot: () => +cfg.btcCs || 1 },
  };
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const fmt = x => (x == null || isNaN(x) ? '-' : SMC.fmt(x));

  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } },
  };
  const cfg = Object.assign({ risk: 100, acct: 'cent', btcCs: 1, sound: true, alertForming: false, newsDay: '', tgToken: '', tgChat: '', view: 'XAU', tf: '5m' }, store.get('smc.cfg', {}));
  const alerted = store.get('smc.alerted', {});
  const save = () => store.set('smc.cfg', cfg);

  const S = { data: { XAU: {}, BTC: {} }, ev: {}, conf: {}, lastSetLen: 0, lastView: '' };

  // ---------- data ----------
  async function klines(sym, tf, limit) {
    const r = await fetch(`${API}/fapi/v1/klines?symbol=${sym}&interval=${tf}&limit=${limit}`);
    if (!r.ok) throw new Error(`Binance ${r.status}`);
    return (await r.json()).map(k => ({ t: k[0] / 1000, o: +k[1], h: +k[2], l: +k[3], c: +k[4] }));
  }
  function merge(arr, fresh) {
    for (const b of fresh) {
      const last = arr[arr.length - 1];
      if (last && b.t === last.t) arr[arr.length - 1] = b;
      else if (!last || b.t > last.t) arr.push(b);
    }
    if (arr.length > 1500) arr.splice(0, arr.length - 1500);
  }
  async function refresh(k) {
    const d = S.data[k], sym = SYMS[k].sym;
    await Promise.all(['15m', '5m', '1h'].map(async tf => {
      if (!d[tf]) d[tf] = await klines(sym, tf, 1000);
      else merge(d[tf], await klines(sym, tf, 3));
    }));
    const live = d['5m'][d['5m'].length - 1];
    const E = SMC.evaluate(d['15m'].slice(0, -1), d['5m'].slice(0, -1), { live, minBuffer: SYMS[k].minBuf });
    E.h1 = SMC.analyze(d['1h'].slice(0, -1)).swing.trend;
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
  const weekend = () => { const d = thaiNow().getUTCDay(); return d === 0 || d === 6; };
  const todayTH = () => thaiNow().toISOString().slice(0, 10);
  const newsToday = () => cfg.newsDay === todayTH();

  // ---------- chart ----------
  const chart = LightweightCharts.createChart($('chart'), {
    autoSize: true,
    layout: { background: { color: '#0b1430' }, textColor: '#c9d3ee', fontFamily: 'Sarabun, sans-serif' },
    grid: { vertLines: { color: '#15204a' }, horzLines: { color: '#15204a' } },
    rightPriceScale: { borderColor: '#26336a' },
    timeScale: { borderColor: '#26336a', timeVisible: true, secondsVisible: false, rightOffset: 12 },
    crosshair: { mode: 0 },
  });
  const series = chart.addCandlestickSeries({ upColor: '#14b07a', downColor: '#E40046', borderVisible: false, wickUpColor: '#14b07a', wickDownColor: '#E40046' });
  let planLines = [];

  function render() {
    const k = cfg.view, tf = cfg.tf, bars = S.data[k][tf], E = S.ev[k];
    if (!bars || !E) return;
    const viewKey = k + tf;
    const data = bars.map(b => ({ time: b.t + TH, open: b.o, high: b.h, low: b.l, close: b.c }));
    if (viewKey !== S.lastView || Math.abs(data.length - S.lastSetLen) > 1) {
      series.setData(data);
      series.applyOptions({ priceFormat: { type: 'price', precision: k === 'XAU' ? 2 : 1, minMove: k === 'XAU' ? 0.01 : 0.1 } });
      if (viewKey !== S.lastView) chart.timeScale().setVisibleLogicalRange({ from: data.length - 160, to: data.length + 10 });
      S.lastView = viewKey;
    } else {
      series.setData(data);
    }
    S.lastSetLen = data.length;
    const A = tf === '15m' ? E.H : E.L;
    series.setMarkers(A.sweeps.slice(-12).map(s => ({
      time: bars[s.idx].t + TH, position: s.dir === 1 ? 'belowBar' : 'aboveBar',
      color: '#f5c400', shape: s.dir === 1 ? 'arrowUp' : 'arrowDown', text: 'sweep',
    })));
    planLines.forEach(l => series.removePriceLine(l));
    planLines = [];
    if (E.plan) {
      const P = E.plan;
      planLines.push(series.createPriceLine({ price: P.entry, color: '#ffffff', lineWidth: 1, lineStyle: 2, title: 'Entry' }));
      planLines.push(series.createPriceLine({ price: P.sl, color: '#E40046', lineWidth: 1, lineStyle: 2, title: 'SL' }));
      if (P.tp != null) planLines.push(series.createPriceLine({ price: P.tp, color: '#14b07a', lineWidth: 1, lineStyle: 2, title: 'TP' }));
    }
    draw();
    renderPanel();
  }

  // overlay: structure lines, OB / FVG boxes, EQH/EQL, premium/discount — drawn on a canvas over the chart
  const ov = $('ov');
  function draw() {
    const k = cfg.view, tf = cfg.tf, E = S.ev[k];
    const ctx = ov.getContext('2d'), w = ov.clientWidth, h = ov.clientHeight, dpr = window.devicePixelRatio || 1;
    if (ov.width !== Math.round(w * dpr) || ov.height !== Math.round(h * dpr)) { ov.width = Math.round(w * dpr); ov.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!E) return;
    const A = tf === '15m' ? E.H : E.L;
    const ts = chart.timeScale();
    const pw = w - chart.priceScale('right').width(), ph = h - ts.height();
    const X = i => ts.logicalToCoordinate(i), Y = p => series.priceToCoordinate(p);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip();
    ctx.font = '12px Sarabun, sans-serif';
    ctx.textBaseline = 'middle';

    const box = (i0, top, bot, fill, stroke, label) => {
      const x0 = X(i0), y0 = Y(top), y1 = Y(bot);
      if (x0 == null || y0 == null || y1 == null) return;
      ctx.fillStyle = fill; ctx.fillRect(x0, y0, pw - x0, y1 - y0);
      if (stroke) { ctx.strokeStyle = stroke; ctx.strokeRect(x0, y0, pw - x0, y1 - y0); }
      if (label) { ctx.fillStyle = '#dfe6ff'; ctx.textAlign = 'right'; ctx.fillText(label, pw - 6, (y0 + y1) / 2); }
    };
    // premium / discount from the swing range
    const R = A.range;
    if (R.top != null && R.btm != null) {
      const i0 = Math.min(R.topIdx, R.btmIdx), span = R.top - R.btm;
      box(i0, R.top, R.top - 0.05 * span, 'rgba(228,0,70,.13)', null, 'Premium');
      box(i0, R.btm + 0.05 * span, R.btm, 'rgba(20,176,122,.13)', null, 'Discount');
      const ye = Y(A.eq), xe = X(i0);
      if (ye != null && xe != null) {
        ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.moveTo(xe, ye); ctx.lineTo(pw, ye); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = '#c9d3ee'; ctx.textAlign = 'right'; ctx.fillText('Equilibrium', pw - 6, ye - 8);
      }
      const bull = A.swing.trend === 1;
      label(X(R.topIdx), Y(R.top) - 10, bull ? 'Weak High' : 'Strong High', '#ff8fae');
      label(X(R.btmIdx), Y(R.btm) + 10, bull ? 'Strong Low' : 'Weak Low', '#7ee2b8');
    }
    // order blocks (live only): swing stronger, internal lighter
    const obs = (list, n, a) => {
      [1, -1].forEach(d => list.filter(o => o.dir === d && o.mitigated === null).slice(-n).forEach(o =>
        box(o.idx, o.top, o.bottom, d === 1 ? `rgba(20,176,122,${a})` : `rgba(228,0,70,${a})`, d === 1 ? 'rgba(20,176,122,.6)' : 'rgba(228,0,70,.6)', '')));
    };
    obs(A.swing.obs, 2, 0.28);
    obs(A.internal.obs, 3, 0.16);
    // fair value gaps (live)
    A.fvg.filter(f => f.mitigated === null).slice(-6).forEach(f => box(f.idx, f.top, f.bottom, 'rgba(245,196,0,.16)', null, 'FVG'));
    // equal highs / lows
    A.eqs.slice(-6).forEach(e => line(e.from, e.to, e.level, e.type === 'EQH' ? '#ff8fae' : '#7ee2b8', [2, 3], e.type));
    // structure
    A.internal.events.slice(-8).forEach(e => line(e.from, e.to, e.level, e.dir === 1 ? '#14b07a' : '#E40046', [4, 3], e.type));
    A.swing.events.slice(-6).forEach(e => line(e.from, e.to, e.level, e.dir === 1 ? '#14b07a' : '#E40046', [], e.type, true));
    ctx.restore();

    function line(i0, i1, p, col, dash, text, bold) {
      const x0 = X(i0), x1 = X(i1), y = Y(p);
      if (x0 == null || x1 == null || y == null) return;
      ctx.strokeStyle = col; ctx.lineWidth = bold ? 1.6 : 1; ctx.setLineDash(dash);
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = col; ctx.textAlign = 'center';
      ctx.font = bold ? '600 12px Sarabun, sans-serif' : '11px Sarabun, sans-serif';
      ctx.fillText(text, (x0 + x1) / 2, y - 8);
      ctx.font = '12px Sarabun, sans-serif';
    }
    function label(x, y, text, col) {
      if (x == null || y == null) return;
      ctx.fillStyle = col; ctx.textAlign = 'left'; ctx.fillText(text, x + 4, y);
    }
  }
  chart.timeScale().subscribeVisibleLogicalRangeChange(() => requestAnimationFrame(draw));
  chart.subscribeCrosshairMove(() => requestAnimationFrame(draw));
  new ResizeObserver(() => requestAnimationFrame(draw)).observe($('chartWrap'));
  setInterval(draw, 1000);

  // ---------- panel ----------
  const NAMES = { bias: 'ทิศ 15m', zone: 'ราคาอยู่ฝั่งถูก/แพง', sweep: 'Sweep (5m)', choch: 'CHoCH กลับตามทิศ (5m)', ob: 'OB (+FVG)', retest: 'แตะ OB', rr: 'RR ≥ 1:2' };
  function statusOf(k) {
    const E = S.ev[k];
    if (!E) return { cls: '', text: 'กำลังโหลด…' };
    if (SYMS[k].gold && goldClosed()) return { cls: 'blocked', text: 'ตลาดทองปิด' };
    if (newsToday()) return { cls: 'blocked', text: 'วันข่าวแดง' };
    if (E.ready) return { cls: 'ready', text: 'Setup ครบ' };
    if (E.forming) return { cls: 'forming', text: 'รอแตะ OB' };
    return { cls: '', text: 'เฝ้าดู' };
  }
  function renderPanel() {
    const k = cfg.view, E = S.ev[k];
    if (!E) return;
    $('price').textContent = `${SYMS[k].name} ${fmt(E.price)}`;
    const st = statusOf(k);
    $('status').className = st.cls; $('status').textContent = st.text;
    $('ckTitle').textContent = `Checklist · ${SYMS[k].name}`;
    const kz = killzone();
    const info = [
      ['1H ทิศเดียวกัน', E.h1 === E.dir && E.dir !== 0, E.h1 === 1 ? 'ขาขึ้น' : E.h1 === -1 ? 'ขาลง' : 'ไม่ชัด'],
      ['เวลา killzone', !!kz, kz || 'นอกช่วง'],
      [SYMS[k].gold ? 'ตลาดทองเปิด' : 'ไม่ใช่วันหยุด', SYMS[k].gold ? !goldClosed() : !weekend(), SYMS[k].gold ? (goldClosed() ? 'ปิด' : 'เปิด') : (weekend() ? 'เสาร์-อาทิตย์ ระวัง' : 'ปกติ')],
      ['ไม่มีข่าวแดงวันนี้', !newsToday(), newsToday() ? 'มีข่าว' : 'ตามที่ตั้งไว้'],
    ];
    $('check').innerHTML = Object.entries(E.items).map(([key, v], i) =>
      `<li class="${v.ok ? 'ok' : ''}"><b class="m">${v.ok ? '✓' : i + 1}</b><span>${NAMES[key]}</span><span class="v">${esc(v.val)}</span></li>`).join('') +
      info.map(([n, ok, v]) => `<li class="info ${ok ? 'ok' : ''}"><b class="m">${ok ? '✓' : '·'}</b><span>${n}</span><span class="v">${esc(v)}</span></li>`).join('');
    const P = E.plan;
    $('planCard').hidden = !P;
    if (P) {
      const unit = cfg.acct === 'cent' ? 'USC' : 'USD';
      $('plan').innerHTML = [
        ['ฝั่ง', P.dir === 1 ? 'BUY' : 'SELL'], ['Entry (ขอบ OB)', fmt(P.entry)], ['SL', fmt(P.sl)], ['TP', fmt(P.tp)],
        ['ระยะ SL', `$${fmt(P.risk)}`], ['RR', `1:${P.rr.toFixed(1)}`],
      ].map(([a, b]) => `<div><small>${a}</small><b>${b}</b></div>`).join('');
      const raw = (+cfg.risk || 0) / (P.risk * SYMS[k].perLot());
      const lot = Math.floor(raw * 100) / 100;
      $('lot').innerHTML = lot >= 0.01
        ? `เสี่ยง ${esc(cfg.risk)} ${unit} → เปิดได้ไม่เกิน <b>${lot.toFixed(2)} lot</b>`
        : `เงินเสี่ยง ${esc(cfg.risk)} ${unit} ไม่พอสำหรับ 0.01 lot ที่ SL นี้ → <b>ข้ามไม้นี้</b>`;
    }
    const c = S.conf, rows = [];
    if (k === 'BTC') {
      rows.push(['Funding rate (8 ชม.)', c.funding != null ? `${(c.funding * 100).toFixed(4)}% ${c.funding > 0.0005 ? '· long แออัด' : c.funding < -0.0003 ? '· short แออัด' : '· ปกติ'}` : '-']);
      rows.push(['Long/Short (บัญชีรายย่อย)', c.ls != null ? `${c.ls.toFixed(2)} ${c.ls > 2 ? '· คน long เยอะ' : c.ls < 0.8 ? '· คน short เยอะ' : ''}` : '-']);
      rows.push(['OI เปลี่ยนใน 1 ชม.', c.oiChg != null ? `${c.oiChg > 0 ? '+' : ''}${c.oiChg.toFixed(2)}%` : '-']);
      if (c.opt) {
        rows.push([`Option หมดอายุ ${c.opt.exp}`, `max pain ${fmt(c.opt.mp)}`]);
        rows.push(['Put ก้อนใหญ่', c.opt.puts.map(fmt).join(', ')]);
        rows.push(['Call ก้อนใหญ่', c.opt.calls.map(fmt).join(', ')]);
      }
    } else {
      rows.push(['DXY (สวนทางกับทอง)', '<a href="https://www.tradingview.com/chart/?symbol=TVC%3ADXY" target="_blank" rel="noopener">เปิดดูใน TradingView</a>']);
      rows.push(['Funding XAUUSDT', c.xauFunding != null ? `${(c.xauFunding * 100).toFixed(4)}%` : '-']);
    }
    $('conf').innerHTML = rows.map(([a, b]) => `<span>${a}</span><span>${b}</span>`).join('');
  }

  // ---------- confirmations ----------
  async function loadConf() {
    try {
      const [pi, ls, oi, px] = await Promise.all([
        fetch(`${API}/fapi/v1/premiumIndex?symbol=BTCUSDT`).then(r => r.json()),
        fetch(`${API}/futures/data/globalLongShortAccountRatio?symbol=BTCUSDT&period=5m&limit=1`).then(r => r.json()),
        fetch(`${API}/futures/data/openInterestHist?symbol=BTCUSDT&period=5m&limit=13`).then(r => r.json()),
        fetch(`${API}/fapi/v1/premiumIndex?symbol=XAUUSDT`).then(r => r.json()),
      ]);
      S.conf.funding = +pi.lastFundingRate;
      S.conf.ls = +ls[0].longShortRatio;
      S.conf.oiChg = (oi[oi.length - 1].sumOpenInterest / oi[0].sumOpenInterest - 1) * 100;
      S.conf.xauFunding = +px.lastFundingRate;
    } catch (e) { console.warn('conf', e); }
  }
  async function loadOptions() {
    try {
      const r = await fetch('https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option').then(r => r.json());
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
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.style.display = 'block';
    clearTimeout(toast.h); toast.h = setTimeout(() => (t.style.display = 'none'), 8000);
  }
  async function telegram(text) {
    if (!cfg.tgToken || !cfg.tgChat) return false;
    const body = new URLSearchParams({ chat_id: cfg.tgChat, text });
    const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(cfg.tgToken)}/sendMessage`, { method: 'POST', body });
    return r.ok;
  }
  function checkAlert(k, E) {
    if (!E.key || (!E.ready && !(E.forming && cfg.alertForming))) return;
    if (newsToday() || (SYMS[k].gold && goldClosed())) return;
    const kind = E.ready ? 'ready' : 'forming';
    const id = `${k}:${kind}:${E.key}`;
    if (alerted[id]) return;
    alerted[id] = Date.now();
    for (const x in alerted) if (Date.now() - alerted[x] > 3 * 86400e3) delete alerted[x];
    store.set('smc.alerted', alerted);
    const P = E.plan, side = E.dir === 1 ? 'BUY' : 'SELL';
    const head = kind === 'ready' ? `✅ ${SYMS[k].name} setup ครบ (${side})` : `⏳ ${SYMS[k].name} กำลังก่อตัว รอแตะ OB (${side})`;
    const body = P ? `Entry ~${fmt(P.entry)}  SL ${fmt(P.sl)}  TP ${fmt(P.tp)}  RR 1:${P.rr.toFixed(1)}` : '';
    const time = thaiNow().toISOString().slice(11, 16);
    const text = `${head}\n${body}\n${E.items.ob.val}\nเวลา ${time} (ไทย) · ดูกราฟยืนยันก่อนเข้า ตั้ง SL ทุกครั้ง`;
    beep(); toast(head);
    try { if ('Notification' in window && Notification.permission === 'granted') new Notification(head, { body }); } catch { }
    telegram(text).catch(() => { });
  }

  // ---------- settings ----------
  function bindSettings() {
    const map = { risk: 'value', acct: 'value', btcCs: 'value', tgToken: 'value', tgChat: 'value', sound: 'checked', alertForming: 'checked' };
    for (const [id, prop] of Object.entries(map)) {
      $(id)[prop] = cfg[id];
      $(id).addEventListener('change', () => { cfg[id] = $(id)[prop]; save(); renderPanel(); });
    }
    $('newsDay').checked = newsToday();
    $('newsDay').addEventListener('change', () => { cfg.newsDay = $('newsDay').checked ? todayTH() : ''; save(); renderPanel(); });
    $('notifBtn').addEventListener('click', async () => {
      beep();
      if (!('Notification' in window)) return toast('เบราว์เซอร์นี้ไม่รองรับ (iPhone: กด "เพิ่มไปยังหน้าจอโฮม" ก่อน)');
      const p = await Notification.requestPermission();
      toast(p === 'granted' ? 'เปิดการแจ้งเตือนแล้ว' : 'ไม่ได้รับอนุญาตให้แจ้งเตือน');
    });
    let lock = null;
    $('wakeBtn').addEventListener('click', async () => {
      try {
        if (lock) { await lock.release(); lock = null; $('wakeBtn').textContent = 'เปิดจอค้างไว้'; return; }
        lock = await navigator.wakeLock.request('screen');
        $('wakeBtn').textContent = 'ปิดจอค้าง';
        lock.addEventListener('release', () => { lock = null; $('wakeBtn').textContent = 'เปิดจอค้างไว้'; });
      } catch { toast('เปิดจอค้างไม่ได้บนเบราว์เซอร์นี้'); }
    });
    $('tgFind').addEventListener('click', async () => {
      try {
        const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(cfg.tgToken)}/getUpdates`).then(r => r.json());
        const ids = [...new Set((r.result || []).map(u => (u.message || u.channel_post || {}).chat?.id).filter(Boolean))];
        if (!ids.length) return toast('ยังไม่เจอ ส่งข้อความหา bot ก่อนแล้วกดใหม่');
        cfg.tgChat = String(ids[ids.length - 1]); $('tgChat').value = cfg.tgChat; save();
        toast('ได้ chat id แล้ว');
      } catch { toast('ติดต่อ Telegram ไม่ได้ (เช็ค token หรือเน็ต)'); }
    });
    $('tgTest').addEventListener('click', async () => {
      try { toast((await telegram('ทดสอบจาก SMC Desk ✅')) ? 'ส่ง Telegram สำเร็จ' : 'ส่งไม่สำเร็จ เช็ค token / chat id'); }
      catch { toast('ติดต่อ Telegram ไม่ได้'); }
    });
    const seg = (id, key) => $(id).addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      cfg[key] = b.dataset.k; save();
      [...$(id).children].forEach(x => x.classList.toggle('on', x === b));
      render();
    });
    seg('symSeg', 'view'); seg('tfSeg', 'tf');
    [...$('symSeg').children].forEach(x => x.classList.toggle('on', x.dataset.k === cfg.view));
    [...$('tfSeg').children].forEach(x => x.classList.toggle('on', x.dataset.k === cfg.tf));
  }

  // ---------- loop ----------
  async function tick() {
    for (const k of Object.keys(SYMS)) {
      try { await refresh(k); } catch (e) { console.warn(k, e); if (k === cfg.view) { $('status').textContent = 'ดึงราคาไม่ได้'; } }
    }
    render();
  }
  bindSettings();
  tick();
  loadConf(); loadOptions();
  setInterval(tick, 15000);
  setInterval(loadConf, 60000);
  setInterval(loadOptions, 30 * 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
}
