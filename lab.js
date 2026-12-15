/* SMC Desk — practice lab.
 *  1) Backtest: run the same 7-step checklist over the past N days of 5m candles, simulate each READY setup.
 *  2) Replay: step through past candles one by one with the SMC drawings + checklist, take practice trades.
 * Same engine (smc.js) and drawings (overlay.js) as the live dashboard. */
{
  const D = window.SMCDesk, { $, esc, fmt, toast, SYMS, NAMES } = D;
  const LB = window.SMCLabels;
  const W5 = 600, W15 = 800;            // analysis windows (candles) — same for backtest and replay
  const API = 'https://fapi.binance.com';
  const ICON_OK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const when = t => new Date(t * 1000).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const signed = (x, d = 2) => (x == null ? '-' : `${x > 0 ? '+' : ''}${x.toFixed(d)}`);
  const lb = (a, t) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m].t < t) lo = m + 1; else hi = m; } return lo; };
  const L = { sym: 'XAU', days: 30, view: 'r', tab: 'bt', data: {}, ts: 0, noNY: false, dOnly: false };   // ts = time stop in candles (0 = off)

  // ---------- segmented controls ----------
  function seg(id, get, set) {
    const el = $(id), paint = () => [...el.children].forEach(x => x.classList.toggle('on', x.dataset.k === String(get())));
    el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b || b.disabled) return; set(b.dataset.k); paint(); });
    paint();
    return paint;
  }

  // ---------- data (paged Binance klines, closed candles only) ----------
  async function klines(sym, tf, n) {
    let out = [], end = Date.now();
    while (out.length < n) {
      const lim = Math.min(1500, n - out.length);
      let r;
      try { r = await fetch(`${API}/fapi/v1/klines?symbol=${sym}&interval=${tf}&limit=${lim}&endTime=${end}`); }
      catch (e) { throw new Error(`Binance: ติดต่อไม่ได้ (${e.message}) เช็คอินเทอร์เน็ต`); }
      if (!r.ok) { let m = ''; try { m = (await r.json()).msg || ''; } catch { } throw new Error(`Binance ตอบกลับ HTTP ${r.status}${m ? ': ' + m : ''}`); }
      const k = await r.json();
      if (!k.length) break;
      out = k.map(x => ({ t: x[0] / 1000, o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[5], tb: +x[9] })).concat(out);   // tb = market-buy volume
      end = k[0][0] - 1;
      if (k.length < lim) break;
    }
    return out;
  }
  async function load(k, days) {
    const c = L.data[k];
    if (c && c.days >= days && Date.now() - c.at < 10 * 60e3) return c;
    const sym = SYMS[k].sym, now = Date.now() / 1000;
    const [l, h, h1] = await Promise.all([klines(sym, '5m', days * 288 + W5), klines(sym, '15m', days * 96 + W15), klines(sym, '1h', days * 24 + 500)]);
    return (L.data[k] = { days, at: Date.now(), l: l.filter(b => b.t + 300 <= now), h: h.filter(b => b.t + 900 <= now), h1: h1.filter(b => b.t + 3600 <= now) });
  }
  // engine state right after 5m candle i closed
  function stateAt(d, i, k) {
    const tEnd = d.l[i].t + 300, hj = lb(d.h, tEnd - 899);
    const lWin = d.l.slice(Math.max(0, i + 1 - W5), i + 1), hWin = d.h.slice(Math.max(0, hj - W15), hj);
    if (hWin.length < 120 || lWin.length < 120) return null;
    const E = D.applyTp(SMC.evaluate(hWin, lWin, { live: d.l[i], minBuffer: SYMS[k].minBuf }));
    return { E, hWin, hj, lOff: i + 1 - lWin.length, hOff: hj - hWin.length };
  }
  const h1Trend = (d, t) => { const n = lb(d.h1, t + 300 - 3599); return n > 80 ? SMC.analyze(d.h1.slice(Math.max(0, n - 500), n)).swing.trend : 0; };

  // ---------- backtest ----------
  // a READY setup as found (no result yet): results are worked out at render time, so the time stop, filters,
  // spread and scalp target can change without running the backtest again
  function found(d, i, E, k) {
    const P = E.plan, t = d.l[i].t, b = d.l[i];
    return { i, t, k, dir: P.dir, entry: P.entry, sl: P.sl, tp: P.tp, rr: P.rr, risk: P.risk, kz: SMCDraw.kzName(t), h1ok: h1Trend(d, t) === P.dir,
      dR: b.v > 0 ? (2 * b.tb - b.v) / b.v * P.dir : null };   // delta of the candle that touched the OB, in the trade's direction
  }
  // first of SL / target / time stop after the touch candle. The stop is checked first when both are hit in one candle
  function exitAt(d, s, tp, N) {
    const buy = s.dir === 1, hitSL = b => (buy ? b.l <= s.sl : b.h >= s.sl), hitTP = b => (buy ? b.h >= tp : b.l <= tp);
    if (hitSL(d.l[s.i])) return { res: 'sl', move: -s.risk, t: d.l[s.i].t };   // touched the OB and the stop inside the same candle
    for (let j = s.i + 1; j < d.l.length; j++) {
      const b = d.l[j];
      if (hitSL(b)) return { res: 'sl', move: -s.risk, t: b.t };
      if (hitTP(b)) return { res: 'tp', move: Math.abs(tp - s.entry), t: b.t };
      if (N && j - s.i >= N) return { res: 'time', move: (b.c - s.entry) * s.dir, t: b.t, exit: b.c };   // still open after N candles: out at the close
    }
    return { res: 'open', move: null, t: null };
  }
  // the scalp target and lots from the calculator's Scalp mode
  function scalpOpts(k) {
    const c = D.cfg, lots = Math.round(Math.max(1, Math.round(+c.scN || 0)) * (+c.scLot || 0) * 100) / 100;
    return { tgt: +c.scTarget || 0, lots, v: SYMS[k].perLot(), spr: D.sprOf(k) };
  }
  // money result of one setup with a scalp target (same entry and stop as the plan)
  function scalpRes(d, s, o, tgt, N) {
    if (!(o.lots > 0 && tgt > 0)) return { usc: null, uscRes: 'open', uscT: null };
    const x = exitAt(d, s, s.entry + s.dir * tgt / (o.lots * o.v), N);
    return { usc: x.move == null ? null : x.move * o.lots * o.v - o.spr * o.lots * o.v, uscRes: x.res, uscT: x.t };
  }
  function evaluate(R) {
    const spr = D.sprOf(R.k), o = scalpOpts(R.k), N = L.ts;
    return R.raw.map(s => {
      const x = exitAt(R.d, s, s.tp, N), cost = spr / s.risk;   // the spread in R, paid on every trade
      return { ...s, res: x.res, exitT: x.t, exit: x.exit, r: x.move == null ? null : x.move / s.risk - cost, ...scalpRes(R.d, s, o, o.tgt, N) };
    });
  }
  const isNY = s => s.kz === 'New York', dOk = s => s.dR != null && s.dR > 0;
  const pass = s => (!L.noNY || !isNY(s)) && (!L.dOnly || dOk(s));
  let running = false;
  async function runBacktest() {
    if (running) return;
    running = true;
    const k = L.sym, days = L.days, btn = $('btRun'), old = btn.innerHTML;
    btn.disabled = true; btn.innerHTML = '<span class="spin"></span>กำลังโหลดราคา…';
    $('btProg').hidden = false; $('btBar').style.width = '0%'; $('btProgTxt').textContent = 'โหลดราคาย้อนหลังจาก Binance…';
    try {
      const d = await load(k, days);
      const start = Math.max(W5, d.l.length - days * 288), total = d.l.length - start;
      btn.innerHTML = '<span class="spin"></span>กำลังไล่ราคา…';
      const sigs = [], seen = new Set();
      for (let i = start; i < d.l.length; i++) {
        if ((i - start) % 150 === 0) {
          $('btBar').style.width = `${(i - start) / total * 100}%`;
          $('btProgTxt').textContent = `ไล่แล้ว ${(i - start).toLocaleString()} จาก ${total.toLocaleString()} แท่ง เจอ ${sigs.length} setup`;
          await new Promise(r => setTimeout(r, 0));
        }
        if (SYMS[k].gold && SMCDraw.goldClosedAt(d.l[i].t)) continue;
        const st = stateAt(d, i, k);
        if (!st) continue;
        const E = st.E;
        if (E.ready && E.key && !seen.has(E.key) && E.plan && E.plan.tpLiq != null) { seen.add(E.key); sigs.push(found(d, i, E, k)); }
      }
      $('btBar').style.width = '100%';
      $('btProgTxt').textContent = `ไล่ครบ ${total.toLocaleString()} แท่ง (${when(d.l[start].t)} ถึง ${when(d.l[d.l.length - 1].t)})`;
      L.results = { k, days, d, raw: sigs, sigs: [], tp: D.cfg.tpMode, unit: D.cfg.acct === 'cent' ? 'USC' : 'USD' };
      renderResults();
    } catch (e) {
      toast(`ย้อนดูผลไม่สำเร็จ: ${e.message}`, 'err');
      $('btProg').hidden = true;
    } finally { running = false; btn.disabled = false; btn.innerHTML = old; }
  }
  // results either in R (key r, closed at exitT) or in money for the scalp target (key usc, closed at uscT)
  const KEYS = { r: ['r', 'exitT'], usc: ['usc', 'uscT'] };
  function stats(list, view = 'r') {
    const [v, tk] = KEYS[view], c = list.filter(s => s[v] != null), w = c.filter(s => s[v] > 0).length;
    let eq = 0, peak = 0, dd = 0;
    c.slice().sort((a, b) => a[tk] - b[tk]).forEach(s => { eq += s[v]; peak = Math.max(peak, eq); dd = Math.min(dd, eq - peak); });
    const tot = c.reduce((a, s) => a + s[v], 0), wins = c.filter(s => s[v] > 0), loss = c.filter(s => s[v] <= 0);
    const aw = wins.length ? wins.reduce((a, s) => a + s[v], 0) / wins.length : 0, al = loss.length ? -loss.reduce((a, s) => a + s[v], 0) / loss.length : 0;
    return { n: c.length, open: list.length - c.length, w, l: c.length - w, wr: c.length ? w / c.length : null, tot, avg: c.length ? tot / c.length : null, dd, need: loss.length && wins.length ? al / (aw + al) : null }; // break-even winrate
  }
  let curveChart = null, curveLine = null;
  function renderResults() {
    const R = L.results; if (!R) return;
    $('btOut').hidden = false;
    const all = evaluate(R), shown = all.filter(pass), o = scalpOpts(R.k), spr = D.sprOf(R.k);
    R.sigs = shown; R.all = all; R.spr = spr; R.sc = o;
    const V = L.view, U = V === 'r' ? 'R' : ` ${R.unit}`, st = stats(shown, V), pct = x => (x == null ? '-' : `${Math.round(x * 100)}%`);
    const money = x => (V === 'r' ? `${signed(x, 1)}R` : `${signed(Math.round(x), 0)}${U}`), money2 = x => (V === 'r' ? `${signed(x)}R` : `${signed(Math.round(x), 0)}${U}`);
    const tsTxt = L.ts ? ` ค้างเกิน ${L.ts * 5 / 60} ชม. ปิดที่ราคาตอนนั้น` : '';
    $('btSub').textContent = (V === 'r'
      ? `ออกที่ TP ${R.tp === '1.5R' ? '1.5R' : 'liquidity'} หรือ SL${tsTxt} หักสเปรด $${fmt(spr)} ต่อไม้แล้ว`
      : `แบบ Scalp: เป้า +${o.tgt} ${R.unit} ที่ ${o.lots.toFixed(2)} lot (ราคาวิ่ง $${fmt(o.tgt / (o.lots * o.v))}) SL ตามแผน${tsTxt} หักสเปรด $${fmt(spr)} = ${Math.round(spr * o.lots * o.v)} ${R.unit} ต่อไม้แล้ว เปลี่ยนเป้าหรือ lot ได้ที่ตัวคำนวณในหน้ากราฟ`)
      + (shown.length < all.length ? ` · กรองเหลือ ${shown.length} จาก ${all.length} ไม้` : '');
    const tile = (label, val, sub = '', cls = '') => `<div class="tile ${cls}"><small>${label}</small><b class="num">${val}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
    $('btTitle').textContent = `ผล ${SYMS[R.k].name} ย้อนหลัง ${R.days} วัน (TP ${R.tp === '1.5R' ? '1.5R' : 'ที่ liquidity'})`;
    $('btTiles').innerHTML = [
      tile('Setup ครบ 7 ข้อ', shown.length, st.open ? `ยังไม่จบ ${st.open}` : 'จบครบทุกไม้'),
      tile('Winrate', pct(st.wr), `ชนะ ${st.w} แพ้ ${st.l}${st.need != null ? ` · ต้องได้ ${pct(st.need)}` : ''}`),
      tile('รวม', st.n ? money(st.tot) : '-', V === 'r' ? 'ถ้าเสี่ยงไม้ละ 1R' : 'ทุกไม้รวมกัน', st.tot >= 0 ? 'pos' : 'neg'),
      tile('เฉลี่ยต่อไม้', st.avg == null ? '-' : money2(st.avg), 'มากกว่า 0 คือได้เปรียบ', (st.avg || 0) >= 0 ? 'pos' : 'neg'),
      tile('ขาดทุนต่อเนื่องสูงสุด', st.n ? money(st.dd) : '-', 'จากจุดสูงสุดของพอร์ต', 'neg'),
    ].join('');
    // groups are always counted from every setup, so the filters can be compared
    const groups = [
      ['ทุก setup', all],
      ['ไม่เข้าช่วง NY killzone', all.filter(s => !isNY(s))],
      ['delta ตอนแตะ OB ตามทิศ', all.filter(dOk)],
      ['ทั้งสองข้อ', all.filter(s => !isNY(s) && dOk(s))],
      ['1H ทิศเดียวกัน', all.filter(s => s.h1ok)],
      ['เข้าช่วง NY killzone', all.filter(isNY)],
    ];
    const rows = groups.map(([n, l]) => { const g = stats(l, V); return `<tr><th scope="row">${n}</th><td>${g.n}</td><td>${pct(g.wr)}</td><td class="${g.tot >= 0 ? 'pos' : 'neg'}">${g.n ? money(g.tot) : '-'}</td><td>${g.avg == null ? '-' : money2(g.avg)}</td></tr>`; }).join('');
    $('btTable').innerHTML = `<thead><tr><th>กลุ่ม (ทุกไม้ ไม่สนตัวกรอง)</th><th>ไม้ที่จบ</th><th>Winrate</th><th>รวม</th><th>เฉลี่ย</th></tr></thead><tbody>${rows}</tbody>`;
    const ny = stats(all.filter(isNY), V), dl = stats(all.filter(dOk), V), base = stats(all, V);
    const better = g => g.avg != null && base.avg != null && g.n >= 3 && g.avg > base.avg;
    $('btInsight').textContent = (st.n < 30
      ? `มีแค่ ${st.n} ไม้ที่จบแล้ว ยังน้อยเกินไปจะสรุปว่าระบบดีหรือไม่ดี ${R.days < 60 ? 'ลองช่วง 60 วัน หรือ' : ''}ดูทั้งทองและ BTC แล้วใช้คู่กับสมุดบันทึก`
      : `มี ${st.n} ไม้ เริ่มพอดูแนวโน้มได้`)
      + (ny.n ? ` ช่วง NY killzone ${ny.n} ไม้ ชนะ ${pct(ny.wr)}` : '')
      + (dl.n ? ` · delta ตามทิศ ${dl.n} ไม้ ${better(dl) ? 'ดีกว่าทุกไม้รวมกัน' : 'ไม่ได้ดีกว่าทุกไม้รวมกัน'}` : '');
    // which scalp target would have done best, same lots and same setups (the filters apply)
    $('btTgtWrap').hidden = V !== 'usc' || !(o.lots > 0 && o.tgt > 0);
    if (V === 'usc' && o.lots > 0 && o.tgt > 0) {
      const tg = [0.5, 1, 1.5, 2, 3, 4].map(m => Math.round(o.tgt * m));
      $('btTgt').innerHTML = `<thead><tr><th>เป้า</th><th>ราคาวิ่ง</th><th>ไม้ที่จบ</th><th>Winrate</th><th>ต้องได้</th><th>รวม</th><th>เฉลี่ย</th><th>ลบสุด</th></tr></thead><tbody>${tg.map(t => {
        const g = stats(shown.map(s => ({ ...s, ...scalpRes(R.d, s, o, t, L.ts) })), 'usc');
        return `<tr class="${t === o.tgt ? 'cur' : ''}"><th scope="row">+${t}${t === o.tgt ? ' (ตอนนี้)' : ''}</th><td>$${fmt(t / (o.lots * o.v))}</td><td>${g.n}</td><td>${pct(g.wr)}</td><td>${pct(g.need)}</td>`
          + `<td class="${g.tot >= 0 ? 'pos' : 'neg'}">${g.n ? signed(Math.round(g.tot), 0) : '-'}</td><td>${g.avg == null ? '-' : signed(Math.round(g.avg), 0)}</td><td class="neg">${g.n ? Math.round(g.dd).toLocaleString() : '-'}</td></tr>`;
      }).join('')}</tbody>`;
    }
    // cumulative R
    const [vk, tk] = KEYS[V], pts = shown.filter(s => s[vk] != null).sort((a, b) => a[tk] - b[tk]);
    $('btCurveTitle').textContent = V === 'r' ? 'R สะสม' : `${R.unit} สะสม`;
    $('btCurveWrap').hidden = pts.length < 2;
    if (pts.length >= 2) {
      if (!curveChart) {
        curveChart = LightweightCharts.createChart($('btCurve'), {
          autoSize: true, layout: { background: { color: '#111c3f' }, textColor: '#c9d3ee', fontFamily: SMCDraw.FONT },
          grid: { vertLines: { visible: false }, horzLines: { color: '#1d2a57' } }, rightPriceScale: { borderVisible: false },
          timeScale: { borderVisible: false, timeVisible: true }, handleScroll: false, handleScale: false, crosshair: { mode: 0 },
        });
        curveLine = curveChart.addBaselineSeries({ baseValue: { type: 'price', price: 0 }, topLineColor: '#2fd99a', topFillColor1: 'rgba(20,176,122,.3)', topFillColor2: 'rgba(20,176,122,.02)', bottomLineColor: '#ff4f7f', bottomFillColor1: 'rgba(228,0,70,.02)', bottomFillColor2: 'rgba(228,0,70,.3)', lineWidth: 2 });
      }
      let sum = 0, last = 0;
      const data = pts.map(s => { sum += s[vk]; let time = s[tk] + 7 * 3600; if (time <= last) time = last + 1; last = time; return { time, value: Math.round(sum * 100) / 100 }; });
      data.unshift({ time: data[0].time - 300, value: 0 });
      curveLine.setData(data); curveChart.timeScale().fitContent();
      curveLine.applyOptions({ priceFormat: { type: 'custom', formatter: v => (V === 'r' ? `${v.toFixed(1)}R` : Math.round(v).toLocaleString()) } });
    }
    const RES = { tp: 'TP', sl: 'SL', time: 'ตัดเวลา', open: 'ยังไม่จบ' };
    $('btList').innerHTML = shown.slice().reverse().map((s, n) => `<li class="bt">
      <span class="jt-top"><span class="badge ${s.dir === 1 ? 'buy' : 'sell'}">${s.dir === 1 ? 'BUY' : 'SELL'}</span><span class="mute">${when(s.t)}</span>
        ${V === 'r' ? `<span class="res ${s.r > 0 ? 'pos' : s.r < 0 ? 'neg' : ''}">${RES[s.res]}${s.r != null ? ` ${signed(s.r, 1)}R` : ''}</span>`
          : `<span class="res ${s.usc > 0 ? 'pos' : s.usc < 0 ? 'neg' : ''}">${RES[s.uscRes]}${s.usc != null ? ` ${signed(Math.round(s.usc), 0)} ${R.unit}` : ''}</span>`}</span>
      <span class="jt-mid num">Entry ${fmt(s.entry)}  SL ${fmt(s.sl)}  TP ${fmt(s.tp)}  RR 1:${s.rr.toFixed(1)}</span>
      <span class="jt-bot"><span class="tag ${isNY(s) ? 'miss' : s.kz ? 'full' : ''}">${isNY(s) ? 'ช่วง NY killzone' : s.kz ? `ใน killzone ${s.kz}` : 'นอก killzone'}</span><span class="tag ${s.h1ok ? 'full' : 'miss'}">${s.h1ok ? '1H ตรงกัน' : '1H ไม่ตรง'}</span>
        ${s.dR != null ? `<span class="tag ${dOk(s) ? 'full' : 'miss'}">delta ${s.dR > 0 ? '+' : '−'}${Math.abs(Math.round(s.dR * 100))}% ${dOk(s) ? 'ตามทิศ' : 'สวนทิศ'}</span>` : ''}
        ${LB.summary(LB.fromSig(s))}<span class="lb-act"><button class="btn sm" data-lab="${n}">ติด label</button><button class="btn sm" data-i="${n}">ดูในกราฟ</button></span></span>
      <div class="lb-slot" hidden></div>
    </li>`).join('') || `<li class="note">${R.raw.length ? 'ไม่มีไม้ที่ผ่านตัวกรอง' : 'ไม่เจอ setup ที่ครบ 7 ข้อในช่วงนี้'}</li>`;
  }
  const sigAt = n => { const a = L.results.sigs; return a[a.length - 1 - n]; }; // list is newest first
  $('btList').addEventListener('click', e => {
    const v = e.target.closest('button[data-i]'), l = e.target.closest('button[data-lab]');
    if (v) review(LB.fromSig(sigAt(+v.dataset.i)));
    if (l) {
      const slot = l.closest('li').querySelector('.lb-slot');
      slot.hidden = !slot.hidden;
      if (!slot.hidden) slot.innerHTML = LB.editorHTML(LB.fromSig(sigAt(+l.dataset.lab)));
      l.textContent = slot.hidden ? 'ติด label' : 'ปิด';
    }
  });
  $('btSaveAll').addEventListener('click', () => {
    if (!L.results || !L.results.sigs.length) return toast('ยังไม่มีไม้ให้บันทึก', 'err');
    const add = LB.saveMany(L.results.sigs.map(LB.fromSig));
    toast(`บันทึกแล้ว ${L.results.sigs.length} ไม้ (ใหม่ ${add}) ดูได้ที่แท็บ Label`, 'ok');
  });

  // ---------- replay ----------
  const rp = { k: null, d: null, cur: 0, tf: '5m', len: 0, view: '', trade: null, timer: null, lastKey: null, planLines: [], tradeLines: [],
    review: null, draft: false, pick: null };   // review = label record drawn on the chart; draft = clicked by hand, not saved yet
  const chart = LightweightCharts.createChart($('rpChart'), SMCDraw.chartOptions());
  const series = chart.addCandlestickSeries(SMCDraw.candleOptions);
  const overlay = SMCDraw.attachOverlay(chart, series);
  const practice = (() => { try { return JSON.parse(localStorage.getItem('smc.practice')) || []; } catch { return []; } })();
  const savePractice = () => { try { localStorage.setItem('smc.practice', JSON.stringify(practice.slice(-300))); } catch { } };

  // open the replay chart on a labelled trade: entry/exit markers + TP/SL boxes, a few candles after the exit
  function review(rec) { setTab('rp', true); openReplay(rec.k, null, rec); }
  function practiceRec(p) {
    const dp = p.k === 'XAU' ? 100 : 10, q = x => Math.round(x * dp) / dp;
    return { id: `p|${p.k}|${p.t}|${p.dir}`, src: 'manual', practice: true, k: p.k, tf: '5m', dir: p.dir, entryT: p.fillT || p.t, entry: q(p.entry),
      sl: q(p.sl), tp: q(p.tp), exitT: p.exitT || null, exit: q(p.res === 'tp' ? p.tp : p.sl), res: p.res, r: p.r, score: p.score,
      plan: p.src === 'plan', scan: !p.exitT, placedT: p.t };
  }
  // replay the candles after an old practice trade (same rules as resolve()) to find when it filled and ended
  function scanPractice(R, d) {
    const buy = R.dir === 1; let j = lb(d.l, R.placedT), filled = !R.plan;
    for (j++; j < d.l.length; j++) {
      const b = d.l[j];
      if (!filled) { if (!(buy ? b.l <= R.entry : b.h >= R.entry)) continue; filled = true; R.entryT = b.t; if (!(buy ? b.l <= R.sl : b.h >= R.sl)) continue; }
      if ((buy ? b.l <= R.sl : b.h >= R.sl) || (buy ? b.h >= R.tp : b.l <= R.tp)) { R.exitT = b.t + 299; break; }
    }
    R.scan = false;
  }
  async function openReplay(k, i, rec) {
    stopPlay(); setPick(false);
    $('rpLoad').hidden = false; $('rpMsg').textContent = 'กำลังโหลดราคาย้อนหลัง…'; $('rpLoad').classList.remove('err'); $('rpLoad').querySelector('.spin').hidden = false;
    try {
      const age = rec ? Math.ceil((Date.now() / 1000 - rec.entryT) / 86400) + 1 : 0;
      if (age > 60) throw new Error('ไม้นี้เก่ากว่า 60 วัน หน้าฝึกโหลดย้อนหลังได้ไม่เกิน 60 วัน');
      const d = await load(k, Math.max(L.days, 7, age));
      if (rp.k !== k) $('rpDist').value = k === 'XAU' ? 5 : 300;
      rp.k = k; rp.d = d; rp.trade = null; rp.lastKey = null; rp.review = rec || null; rp.draft = false;
      if (rec && rec.scan) scanPractice(rec, d);
      if (rec) {
        const ei = lb(d.l, rec.entryT), xi = rec.exitT ? lb(d.l, rec.exitT) : ei + 30;
        i = Math.min(d.l.length - 1, Math.max(W5, xi + 8, ei + 8));
      }
      rp.cur = i == null ? Math.floor(W5 + 300 + Math.random() * (d.l.length - W5 - 600)) : i;
      $('rpPos').max = d.l.length - 1; $('rpPos').min = W5;
      $('rpLoad').hidden = true;
      rpRender(true); paintReview();
    } catch (e) {
      $('rpLoad').classList.add('err'); $('rpLoad').querySelector('.spin').hidden = true;
      $('rpMsg').textContent = `โหลดไม่ได้: ${e.message}`;
    }
  }
  function rpRender(jump) {
    const d = rp.d; if (!d) return;
    const st = stateAt(d, rp.cur, rp.k); if (!st) return;
    const E = st.E, tf = rp.tf;
    const bars = tf === '5m' ? d.l.slice(0, rp.cur + 1) : d.h.slice(0, st.hj);
    const A = tf === '5m' ? E.L : E.H, off = tf === '5m' ? st.lOff : st.hOff;
    const view = rp.k + tf, bar = b => ({ time: b.t + SMCDraw.TH, open: b.o, high: b.h, low: b.l, close: b.c });
    if (jump || view !== rp.view || bars.length < rp.len || bars.length > rp.len + 1) {
      series.setData(bars.map(bar));
      series.priceScale().applyOptions({ autoScale: true });   // a dragged price axis stops auto-fitting; refit on every jump
      series.applyOptions({ priceFormat: { type: 'price', precision: rp.k === 'XAU' ? 2 : 1, minMove: rp.k === 'XAU' ? 0.01 : 0.1 } });
      // zoom: around the reviewed trade, otherwise the last ~130 candles. Again on the next frame, because the
      // chart may have just become visible (it was in a hidden tab) and resizes after this call
      let range = { from: bars.length - 130, to: bars.length + 14 };
      const R = rp.review;
      if (R) {
        const sec = tf === '5m' ? 300 : 900, ix = t => SMCDraw.idxOf(bars, t - sec + 1);
        const ei = ix(R.entryT), xi = R.exitT ? ix(R.exitT) : bars.length - 1;
        range = { from: Math.max(0, ei - Math.max(50, (xi - ei) * 0.6)), to: Math.max(xi, bars.length - 1) + 12 };
      }
      chart.timeScale().setVisibleLogicalRange(range);
      requestAnimationFrame(() => chart.timeScale().setVisibleLogicalRange(range));
      rp.view = view;
    } else if (bars.length === rp.len + 1) series.update(bar(bars[bars.length - 1]));
    rp.len = bars.length;
    const lay = D.cfg.layers;
    const scene = SMCDraw.sceneFor({ A, E, bars, hbars: st.hWin, off, tf, L: lay });
    const marks = lay.sweep ? SMCDraw.sweepMarkers(A, bars, off) : [];
    if (rp.review) drawReview(rp.review, bars, tf, scene, marks);
    series.setMarkers(marks.sort((a, b) => a.time - b.time));
    overlay.set(scene);
    // engine plan (thin dashed) and the practice trade (solid)
    rp.planLines.forEach(l => series.removePriceLine(l)); rp.planLines = [];
    if (E.plan && !rp.trade && !rp.review) {
      const P = E.plan;
      rp.planLines.push(series.createPriceLine({ price: P.entry, color: 'rgba(255,255,255,.7)', lineWidth: 1, lineStyle: 2, title: 'แผน Entry' }));
      rp.planLines.push(series.createPriceLine({ price: P.sl, color: 'rgba(255,79,127,.8)', lineWidth: 1, lineStyle: 2, title: 'แผน SL' }));
      if (P.tp != null) rp.planLines.push(series.createPriceLine({ price: P.tp, color: 'rgba(47,217,154,.8)', lineWidth: 1, lineStyle: 2, title: 'แผน TP' }));
    }
    rp.tradeLines.forEach(l => series.removePriceLine(l)); rp.tradeLines = [];
    if (rp.trade) {
      const T = rp.trade;
      rp.tradeLines.push(series.createPriceLine({ price: T.entry, color: '#ffffff', lineWidth: 2, lineStyle: 0, title: `ไม้ฝึก ${T.dir === 1 ? 'BUY' : 'SELL'}${T.pending ? ' (รอเข้า)' : ''}` }));
      rp.tradeLines.push(series.createPriceLine({ price: T.sl, color: '#ff4f7f', lineWidth: 2, lineStyle: 0, title: 'SL' }));
      rp.tradeLines.push(series.createPriceLine({ price: T.tp, color: '#2fd99a', lineWidth: 2, lineStyle: 0, title: 'TP' }));
    }
    // panel
    const b = d.l[rp.cur];
    $('rpTime').textContent = when(b.t + 300);
    $('rpPrice').textContent = fmt(b.c);
    $('rpPos').value = rp.cur;
    const items = Object.entries(E.items), n = items.filter(([, v]) => v.ok).length, cur = items.findIndex(([, v]) => !v.ok);
    $('rpProgBar').style.width = `${n / 7 * 100}%`; $('rpProgTxt').textContent = `${n}/7`;
    const status = E.ready ? ['ready', 'Setup ครบ'] : E.forming ? ['forming', 'รอแตะ OB'] : ['', `เฝ้าดู ${n}/7`];
    $('rpStatus').className = `badge ${status[0]}`; $('rpStatus').textContent = status[1];
    $('rpCheck').innerHTML = items.map(([key, v], i) =>
      `<li class="${v.ok ? 'ok' : ''} ${i === cur ? 'cur' : ''}"><b class="m">${v.ok ? ICON_OK : i + 1}</b><span>${NAMES[key]}</span><span class="v">${esc(v.val)}</span></li>`).join('');
    const kz = SMCDraw.kzName(b.t + 300);
    $('rpKz').textContent = kz ? `อยู่ในช่วง killzone ${kz}` : 'นอกช่วง killzone';
    $('rpPlanBtn').disabled = !E.plan || !!rp.trade;
    $('rpBuy').disabled = $('rpSell').disabled = !!rp.trade;
    $('rpCancel').hidden = !rp.trade;
    $('rpBack').disabled = !!rp.trade || rp.cur <= W5;
    $('rpTradeInfo').textContent = rp.trade
      ? `ไม้ฝึก ${rp.trade.dir === 1 ? 'BUY' : 'SELL'} ${rp.trade.pending ? 'ตั้งรอเข้า (limit) ที่' : 'เข้าแล้วที่'} ${fmt(rp.trade.entry)} SL ${fmt(rp.trade.sl)} TP ${fmt(rp.trade.tp)} กดแท่งถัดไปเพื่อดูผล`
      : E.plan ? `ระบบมีแผน: Entry ${fmt(E.plan.entry)} SL ${fmt(E.plan.sl)} TP ${fmt(E.plan.tp)} RR 1:${E.plan.rr.toFixed(1)}` : 'ยังไม่มีแผนจากระบบ จะลองเข้าเองก็ได้';
    rp.E = E;
    if (!rp.draft) $('rpReview').hidden = !rp.review;
    return E;
  }
  function drawReview(R, bars, tf, scene, marks) {
    const sec = tf === '5m' ? 300 : 900, last = bars.length - 1;
    const ix = t => SMCDraw.idxOf(bars, t - sec + 1);   // the chart candle that contains time t
    if (!bars.length || R.entryT > bars[last].t + sec) return;   // entry not reached yet on this chart
    const ei = ix(R.entryT), done = R.exitT != null && R.exitT <= bars[last].t + sec - 1;
    const xi = done ? ix(R.exitT) : last, buy = R.dir === 1;
    const G = 'rgba(20,176,122,.20)', Gs = 'rgba(60,220,160,.85)', Rf = 'rgba(228,0,70,.20)', Rs = 'rgba(255,90,140,.85)';
    if (R.tp != null) scene.boxes.push({ i0: ei, i1: xi, top: Math.max(R.entry, R.tp), bot: Math.min(R.entry, R.tp), fill: G, stroke: Gs, label: 'TP', left: true, pri: 0 });
    if (R.sl != null) scene.boxes.push({ i0: ei, i1: xi, top: Math.max(R.entry, R.sl), bot: Math.min(R.entry, R.sl), fill: Rf, stroke: Rs, label: 'SL', left: true, pri: 0 });
    if (R.tp == null && R.exit != null && done) {   // hand-marked without TP: shade entry → exit by result
      const win = (R.exit - R.entry) * R.dir >= 0;
      scene.boxes.push({ i0: ei, i1: xi, top: Math.max(R.entry, R.exit), bot: Math.min(R.entry, R.exit), fill: win ? G : Rf, stroke: win ? Gs : Rs, pri: 0 });
    }
    scene.lines.push({ i0: ei, i1: xi, p: R.entry, col: '#ffffff', dash: [], text: `เข้า ${fmt(R.entry)}`, pri: 0, bold: true });
    marks.push({ time: bars[ei].t + SMCDraw.TH, position: buy ? 'belowBar' : 'aboveBar', color: buy ? '#2fd99a' : '#ff4f7f', shape: buy ? 'arrowUp' : 'arrowDown', text: `เข้า ${buy ? 'BUY' : 'SELL'}` });
    if (done) {
      const o = LB.outcome(R), r = o.r ?? R.r, win = (o.move ?? r ?? 0) >= 0;
      const txt = R.res === 'tp' ? `TP ${r != null ? (r > 0 ? '+' : '') + r.toFixed(1) + 'R' : ''}` : R.res === 'sl' ? 'SL -1R' : `ออก ${o.move != null ? (o.move > 0 ? '+' : '') + o.move.toFixed(2) : ''}`;
      marks.push({ time: bars[xi].t + SMCDraw.TH, position: buy === win ? 'aboveBar' : 'belowBar', color: win ? '#2fd99a' : '#ff4f7f', shape: 'circle', text: txt });
    }
  }
  // ---------- why did price go this way? (read back from the chart with the same SMC rules) ----------
  function explain(R) {
    const d = rp.d, k = R.k;
    if (!d || R.exit == null || R.exitT == null || k !== rp.k) return null;
    const ei = Math.min(lb(d.l, R.entryT), d.l.length - 1), xi = Math.max(ei, Math.min(lb(d.l, R.exitT + 1) - 1, d.l.length - 1));
    const s0 = stateAt(d, Math.max(ei - 1, 0), k), s1 = stateAt(d, xi, k);
    if (!s0 || !s1) return null;
    const E0 = s0.E, E1 = s1.E, buy = R.dir === 1, move = R.exit - R.entry, m = Math.sign(move) || 0, win = move * R.dir > 0;
    const risk = R.sl != null ? Math.abs(R.entry - R.sl) : null;
    const amt = x => (risk ? `${x > 0 ? '+' : ''}${(x / risk).toFixed(1)}R` : signed(x));
    const UPDN = x => (x === 1 ? 'ขาขึ้น' : x === -1 ? 'ขาลง' : 'ไม่ชัด'), WAY = x => (x === 1 ? 'ขึ้น' : 'ลง');
    const out = { head: '', ctx: [], mid: [], end: [] };
    const add = (arr, help, text) => arr.push({ help, text });   // help = helped this trade (true) / hurt it (false) / neutral (null)
    const helps = dirOfMove => (dirOfMove === 0 ? null : dirOfMove === R.dir);
    out.head = m === 0 ? 'ราคาแทบไม่ขยับจากจุดเข้า' : `ราคาไป${WAY(m)} (ทาง ${m === 1 ? 'BUY' : 'SELL'}) ${fmt(Math.abs(move))} ไม้ ${buy ? 'BUY' : 'SELL'} นี้จึง${win ? 'ได้' : 'เสีย'}`;
    // ---- before entry ----
    const t15 = E0.H.swing.trend, h1 = h1Trend(d, R.entryT);
    if (t15) add(out.ctx, helps(t15), t15 === m ? `โครงสร้างใหญ่ 15m เป็น${UPDN(t15)}อยู่ก่อนแล้ว ราคาไปตามเทรนด์ใหญ่` : `15m เป็น${UPDN(t15)} แต่ราคาไปทางตรงข้าม เป็นการย่อตัวหรือเริ่มกลับตัว`);
    if (h1) add(out.ctx, helps(h1), `1H เป็น${UPDN(h1)} ${h1 === m ? 'ตรงกับทางที่ราคาไป' : 'สวนกับทางที่ราคาไป'}`);
    const lastH = s0.hWin[s0.hWin.length - 1];
    if (E0.H.eq != null && lastH) {
      const disc = lastH.c < E0.H.eq;
      add(out.ctx, m === 0 ? null : helps(disc ? 1 : -1), disc ? `ตอนเข้าราคาอยู่ฝั่งถูก (Discount) ของ 15m ฝั่งนี้คนรอซื้อเยอะ มักเด้งขึ้น${m === -1 ? ' แต่รอบนี้ยังลงต่อ' : ''}`
        : `ตอนเข้าราคาอยู่ฝั่งแพง (Premium) ของ 15m ฝั่งนี้คนรอขายเยอะ มักย่อลง${m === 1 ? ' แต่รอบนี้ยังขึ้นต่อ' : ''}`);
    }
    const sw = E0.L.sweeps.filter(x => x.idx + s0.lOff >= ei - 36 && x.idx + s0.lOff < ei).pop();   // last sweep in the 3 h before entry
    if (sw) add(out.ctx, helps(sw.dir), `ก่อนเข้า ราคากวาด${sw.dir === 1 ? 'จุดต่ำ' : 'จุดสูง'} ${fmt(sw.level)} (${sw.src}) แล้วปิดกลับ = เก็บ stop ฝั่ง${sw.dir === 1 ? 'คนซื้อ' : 'คนขาย'}ไปแล้ว มักเป็นจุดเริ่มวิ่ง${WAY(sw.dir)}`);
    const kz = SMCDraw.kzName(R.entryT);
    add(out.ctx, kz ? true : null, kz ? `เข้าในช่วง killzone ${kz} ช่วงที่เงินใหญ่เข้า ราคามักวิ่งจริง` : 'เข้านอก killzone ราคามักแกว่งไปมา หลอกได้ง่าย');
    // ---- during the trade ----
    const path = d.l.slice(ei, xi + 1);
    let mfe = 0, mae = 0, big = path[0];
    for (const b of path) {
      mfe = Math.max(mfe, buy ? b.h - R.entry : R.entry - b.l); mae = Math.min(mae, buy ? b.l - R.entry : R.entry - b.h);
      if (Math.abs(b.c - b.o) > Math.abs(big.c - big.o)) big = b;
    }
    const evs = [...E1.L.internal.events, ...E1.L.swing.events].map(e => ({ ...e, at: e.to + s1.lOff })).filter(e => e.at > ei && e.at <= xi).sort((a, b) => a.at - b.at);
    // lost: the last opposite break before the exit is the warning; won: an opposite break on the way was a fake-out
    const opp = evs.filter(e => e.dir === -R.dir), withMe = evs.filter(e => e.dir === R.dir);
    const early = opp.filter(e => e.at < xi);   // breaks in the exit candle itself came too late to act on
    if (win && opp.length) add(out.mid, false, `${when(d.l[opp[0].at].t + 300)} เคยเกิด ${opp[0].type} ${UPDN(opp[0].dir)}ที่ ${fmt(opp[0].level)} สวนไม้นี้ แต่ไม่ไปต่อ ราคากลับมาทางเดิม`);
    if (!win && early.length) { const e = early[early.length - 1]; add(out.mid, false, `${when(d.l[e.at].t + 300)} เกิด ${e.type} ${UPDN(e.dir)}ที่ ${fmt(e.level)} ก่อนโดน SL = โครงสร้าง 5m เปลี่ยนไปทาง${WAY(e.dir)} เป็นสัญญาณเตือนให้ออกก่อนได้`); }
    else if (!win && opp.length) add(out.mid, false, `โครงสร้าง 5m เพิ่งเปลี่ยนไปทาง${WAY(opp[0].dir)} (${opp[0].type}) ในแท่งที่โดน SL เลย ไม่มีสัญญาณเตือนล่วงหน้า`);
    if (withMe.length) add(out.mid, true, `ระหว่างทางทำ BOS/CHoCH ${UPDN(R.dir)} ${withMe.length} ครั้ง ยืนยันแรงฝั่งเดียวกับไม้นี้`);
    if (E1.H.swing.trend !== t15 && E1.H.swing.trend) add(out.mid, helps(E1.H.swing.trend), `ระหว่างไม้ โครงสร้าง 15m พลิกเป็น${UPDN(E1.H.swing.trend)}`);
    if (win && risk && -mae >= risk) add(out.mid, false, `ระหว่างทางราคาย้อนไปถึง SL ${fmt(R.sl)} แล้ว (ติดลบสุด ${amt(mae)}) ถ้าตั้ง SL นี้จริง ไม้นี้จะโดน SL ก่อน ไม่ได้กำไรนี้`);
    else if (win) add(out.mid, null, `ระหว่างทางติดลบมากสุด ${amt(mae)} ก่อนไปถึง${R.res === 'tp' ? ' TP' : 'จุดออก'}`);
    else add(out.mid, null, `ระหว่างทางเคยบวกสุด ${amt(mfe)}${risk && mfe >= risk ? ' ถ้าเลื่อน SL ไปบังทุนตอนบวก 1R ไม้นี้จะไม่เสีย' : ''}`);
    const atr = E0.L.atr[E0.L.atr.length - 1] || 0, bigMove = big.c - big.o, bkz = SMCDraw.kzName(big.t);
    if (atr && Math.abs(bigMove) > 2.5 * atr) add(out.mid, helps(Math.sign(bigMove)), `แท่งที่วิ่งแรงสุด ${signed(bigMove)} เวลา ${when(big.t)} (${bkz ? 'ช่วง ' + bkz : 'นอก killzone'}) แรงกว่าปกติมาก ถ้าตรงกับเวลาข่าว (เช่น 19:30 หรือ 20:30 ไทย) น่าจะมาจากข่าว เว็บนี้ไม่รู้ข่าว เช็คใน Forex Factory`);
    // ---- at the end ----
    const hiP = Math.max(...path.map(b => b.h)), loP = Math.min(...path.map(b => b.l));
    // liquidity above highs (PDH, Asia H, EQH) is taken by an up move, below lows (PDL, Asia L, EQL) by a down move
    const levels = [...SMCDraw.dailyLevels(d.h.slice(0, s0.hj)).map(v => ({ name: v.name, p: v.price, hi: /H$/.test(v.name) })),
      ...E0.H.eqs.slice(-4).map(e => ({ name: `${e.type} 15m`, p: e.level, hi: e.type === 'EQH' })), ...E0.L.eqs.slice(-4).map(e => ({ name: `${e.type} 5m`, p: e.level, hi: e.type === 'EQH' }))];
    const hit = levels.filter(v => (m === 1 ? v.hi && v.p > R.entry && hiP >= v.p : m === -1 ? !v.hi && v.p < R.entry && loP <= v.p : false))
      .sort((a, b) => Math.abs(b.p - R.entry) - Math.abs(a.p - R.entry)).slice(0, 2);
    if (hit.length) add(out.end, helps(m), `ราคา${WAY(m)}ไปเก็บ liquidity ที่ ${hit.map(v => `${v.name} ${fmt(v.p)}`).join(' และ ')} (จุดที่ stop ของคนอื่นกองอยู่)`);
    if (!win && R.sl != null && (R.res === 'sl' || (buy ? loP <= R.sl : hiP >= R.sl))) {
      const slBar = path.find(b => (buy ? b.l <= R.sl : b.h >= R.sl)) || path[path.length - 1];
      const closedThrough = buy ? slBar.c < R.sl : slBar.c > R.sl;
      add(out.end, false, closedThrough ? 'แท่งที่โดน SL ปิดทะลุ SL ไปเลย = ฝั่งตรงข้ามแรงจริง ไม่ใช่แค่หลอก' : 'แท่งที่โดน SL แค่ไส้เทียนแทงแล้วปิดกลับ = ลักษณะโดนกวาด stop');
      if (R.tp != null) {
        const after = d.l.slice(xi + 1, xi + 49), j = after.findIndex(b => (buy ? b.h >= R.tp : b.l <= R.tp));
        if (j >= 0) add(out.end, null, `หลังโดน SL ราคากลับไปถึง TP ภายใน ${Math.max(1, Math.round((j + 1) * 5 / 60))} ชม. แปลว่าทิศถูก แต่ SL แคบไปหรือเข้าเร็วไป`);
        else if (after.length >= 48) add(out.end, null, 'หลังโดน SL อีก 4 ชม. ราคายังไม่กลับไป TP แปลว่าทิศผิดจริง SL ทำหน้าที่ถูกแล้ว');
      }
    }
    return out;
  }
  function whyHTML(R) {
    const x = explain(R);
    if (!x) return '';
    const li = a => a.map(r => `<li class="${r.help === true ? 'pos' : r.help === false ? 'neg' : ''}">${esc(r.text)}</li>`).join('');
    return `<h3>ทำไมราคาไปทางนี้</h3><p class="why-head">${esc(x.head)}</p>
      ${x.ctx.length ? `<h4>ก่อนเข้า</h4><ul>${li(x.ctx)}</ul>` : ''}${x.mid.length ? `<h4>ระหว่างไม้</h4><ul>${li(x.mid)}</ul>` : ''}${x.end.length ? `<h4>ตอนจบ</h4><ul>${li(x.end)}</ul>` : ''}
      <p class="note">สีเขียว = ช่วยไม้นี้ สีแดง = ทำให้ไม้นี้เสีย อ่านจากกราฟย้อนหลังด้วยกฎ SMC ไม่ใช่สาเหตุที่แน่นอน ระบบไม่เห็นข่าวและปัจจัยพื้นฐาน</p>`;
  }
  function paintReview() {
    const R = rp.review, card = $('rpReview');
    card.hidden = !R;
    if (!R) return;
    const o = LB.outcome(R), r = o.r ?? R.r;
    $('rvTitle').textContent = rp.draft ? 'จุดที่กดเอง (ยังไม่บันทึก)' : R.practice ? `ไม้ฝึก ${R.plan ? 'ตามแผน' : 'เข้าเอง'} ครบ ${R.score}/7` : R.src === 'engine' ? 'ไม้จาก backtest' : 'จุดที่กดเอง';
    $('rvInfo').textContent = `${R.dir === 1 ? 'BUY' : 'SELL'} เข้า ${fmt(R.entry)} ${when(R.entryT)}` +
      (R.exit != null ? `\nออก ${fmt(R.exit)}${R.exitT ? ' ' + when(R.exitT) : ''}` : '\nยังไม่จบในข้อมูลที่มี') +
      (R.sl != null ? `\nSL ${fmt(R.sl)}` : '') + (R.tp != null ? `  TP ${fmt(R.tp)}` : '') +
      (o.move != null ? `\nผล ${signed(o.move)}${r != null ? ` (${signed(r, 2)}R)` : ''}` : '');
    $('rvDraft').hidden = !rp.draft;
    if (rp.draft) [...$('rvDir').children].forEach(b => b.classList.toggle('on', +b.dataset.k === R.dir));
    $('rvWhy').innerHTML = whyHTML(R);
    $('rvEd').innerHTML = rp.draft ? '' : LB.editorHTML(R);
  }
  // ---------- hand-marked entry / exit ----------
  const hint = t => { $('rpHint').hidden = !t; $('rpHint').textContent = t; };   // instructions on the chart, not a toast (a toast covers the chart on a phone)
  function setPick(on) {
    rp.pick = on ? { step: 'entry' } : null;
    $('rpPick').classList.toggle('on', on); $('rpChart').classList.toggle('picking', on);
    hint(on ? 'แตะแท่งที่จะเข้า ตรงระดับราคาที่ต้องการ' : '');
    if (on) stopPlay();
  }
  // read taps straight from the browser: the chart's own click event drops the second of two quick clicks (it
  // becomes a double-click). A tap = pointer released within 6 px of where it went down, so dragging still pans.
  let down = null;
  $('rpChart').addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; }, true);
  $('rpChart').addEventListener('pointerup', e => {
    if (!rp.pick || !down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y); down = null;
    if (moved > 6) return;
    const r = $('rpChart').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    onPick({ time: chart.timeScale().coordinateToTime(x), point: { x, y } });
  }, true);
  function onPick(p) {
    if (!rp.pick || !rp.d || !p || p.time == null || !p.point) return;
    const t = p.time - SMCDraw.TH, sec = rp.tf === '5m' ? 300 : 900;
    const src = rp.tf === '5m' ? rp.d.l : rp.d.h, b = src[lb(src, t)];
    if (!b || b.t !== t) return;
    let price = series.coordinateToPrice(p.point.y);
    if (price == null) return;
    price = Math.min(b.h, Math.max(b.l, price));   // you can only trade inside the candle's range
    price = Math.round(price * (rp.k === 'XAU' ? 100 : 10)) / (rp.k === 'XAU' ? 100 : 10);
    if (rp.pick.step === 'entry') {
      rp.pick = { step: 'exit', t, price };
      rp.review = { id: `m|${Date.now()}`, src: 'manual', k: rp.k, tf: rp.tf, dir: 1, entryT: t, entry: price, sl: null, tp: null, exitT: null, exit: null, res: 'manual', r: null };
      rp.draft = true; rpRender(false); paintReview();
      hint('ได้จุดเข้าแล้ว แตะแท่งที่จะออก');
      return;
    }
    if (t < rp.pick.t) return hint('จุดออกต้องอยู่แท่งเดียวกันหรือหลังจุดเข้า แตะใหม่');
    const R = rp.review;
    R.exitT = t + sec - 1; R.exit = price; R.dir = price >= R.entry ? 1 : -1;   // guess: the side that made money; change it below
    const i = lb(rp.d.l, R.entryT), stE = stateAt(rp.d, Math.min(i, rp.d.l.length - 1), rp.k);
    R.kz = SMCDraw.kzName(R.entryT); R.h1ok = h1Trend(rp.d, R.entryT) === R.dir; R.score = stE ? Object.values(stE.E.items).filter(v => v.ok).length : null;
    setPick(false); rpRender(false); paintReview();
    if (window.innerWidth < 900) $('rpReview').scrollIntoView({ behavior: 'smooth', block: 'start' });   // phone: the card is below the chart
    toast('ได้จุดออกแล้ว เลือกฝั่ง ใส่ SL ถ้ามี แล้วกดบันทึก', 'info');
  }
  function step(n) {
    const d = rp.d; if (!d) return;
    for (let s = 0; s < n; s++) {
      if (rp.cur >= d.l.length - 1) { stopPlay(); toast('ถึงแท่งล่าสุดแล้ว', 'info'); break; }
      rp.cur++;
      if (rp.trade && resolve(d.l[rp.cur])) break;
    }
    const E = rpRender(false);
    if (rp.timer && E && E.ready && E.key !== rp.lastKey) { rp.lastKey = E.key; stopPlay(); toast('Setup ครบ 7 ข้อ หยุดให้ตัดสินใจ', 'alert'); }
  }
  function resolve(b) {
    const T = rp.trade, buy = T.dir === 1;
    if (T.pending) { // limit order at the OB edge: wait for price to come back to it
      const filled = buy ? b.l <= T.entry : b.h >= T.entry;
      if (!filled) {
        if (buy ? b.h >= T.tp : b.l <= T.tp) {
          rp.trade = null; stopPlay();
          toast('ราคาวิ่งไปถึง TP ก่อนย้อนมาแตะ Entry ไม้นี้ไม่ได้เข้า (ไม่นับผล)', 'info', false);
          return true;
        }
        return false;
      }
      T.pending = false; T.i = rp.cur; T.fillT = b.t;
      if (!(buy ? b.l <= T.sl : b.h >= T.sl)) return false; // filled; TP in the fill candle is not counted (order unknown)
    }
    const sl = buy ? b.l <= T.sl : b.h >= T.sl, tp = buy ? b.h >= T.tp : b.l <= T.tp;
    if (!sl && !tp) return false;
    const r = sl ? -1 : Math.abs(T.tp - T.entry) / Math.abs(T.entry - T.sl), bars = rp.cur - T.i;
    practice.push({ k: rp.k, t: T.t, fillT: T.fillT || T.t, exitT: b.t + 299, dir: T.dir, entry: T.entry, sl: T.sl, tp: T.tp, src: T.src, score: T.score, res: sl ? 'sl' : 'tp', r, bars });
    savePractice(); rp.trade = null; renderPractice(); stopPlay();
    toast(`ไม้ฝึกจบ: ${sl ? 'โดน SL' : 'ถึง TP'} ${signed(r, 1)}R ใช้เวลา ${bars} แท่ง (${bars * 5} นาที)`, sl ? 'err' : 'ok', false);
    return true;
  }
  function enter(dir, src) {
    const E = rp.E, b = rp.d.l[rp.cur]; if (!E) return;
    let entry, sl, tp;
    if (src === 'plan') { entry = E.plan.entry; sl = E.plan.sl; tp = E.plan.tp; dir = E.plan.dir; }
    else {
      const dist = parseFloat($('rpDist').value), rr = parseFloat($('rpRR').value);
      if (!(dist > 0) || !(rr > 0)) return toast('ใส่ระยะ SL และ RR ก่อน', 'err');
      entry = b.c; sl = entry - dir * dist; tp = entry + dir * dist * rr;
    }
    if (tp == null) return toast('แผนนี้ไม่มี TP ลองเข้าเองแทน', 'err');
    const pending = src === 'plan' && !E.items.retest.ok;
    rp.trade = { dir, entry, sl, tp, src, pending, i: rp.cur, t: b.t, score: Object.values(E.items).filter(v => v.ok).length };
    rpRender(false);
  }
  function stopPlay() { if (rp.timer) { clearInterval(rp.timer); rp.timer = null; } $('rpPlay').innerHTML = PLAY; }
  const PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>เล่นอัตโนมัติ';
  const PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>หยุด';

  function renderPractice() {
    const c = practice.filter(p => p.r != null), w = c.filter(p => p.r > 0).length, tot = c.reduce((a, p) => a + p.r, 0);
    $('ppStats').innerHTML = c.length
      ? `<div class="tile"><small>ไม้ฝึก</small><b class="num">${c.length}</b></div><div class="tile"><small>Winrate</small><b class="num">${Math.round(w / c.length * 100)}%</b></div><div class="tile ${tot >= 0 ? 'pos' : 'neg'}"><small>R รวม</small><b class="num">${signed(tot, 1)}R</b></div>`
      : '';
    $('ppEmpty').hidden = c.length > 0;
    $('ppClear').hidden = !c.length;
    $('ppList').innerHTML = practice.slice(-15).reverse().map(p => `<li class="pp"><span class="badge ${p.dir === 1 ? 'buy' : 'sell'}">${p.dir === 1 ? 'BUY' : 'SELL'}</span>
      <span>${esc(SYMS[p.k]?.short || p.k)} ${when(p.t)}</span><span class="mute">${p.src === 'plan' ? 'ตามแผน' : 'เข้าเอง'} ครบ ${p.score}/7</span>
      <b class="num ${p.r > 0 ? 'pos' : 'neg'}">${p.res === 'tp' ? 'TP' : 'SL'} ${signed(p.r, 1)}R</b>
      <button class="btn sm pp-view" data-n="${practice.indexOf(p)}">ดูในกราฟ + ทำไม</button></li>`).join('');
  }

  // ---------- wiring ----------
  const tabs = { bt: 'labBt', rp: 'labRp', lb: 'labLb' };
  let paintTab;
  function setTab(t, quiet) {
    L.tab = t; Object.entries(tabs).forEach(([k, id]) => ($(id).hidden = k !== t)); if (paintTab) paintTab();
    if (t === 'rp' && !rp.d && !quiet) openReplay(L.sym, null);
    if (t === 'lb') LB.render();
    window.scrollTo(0, 0);
  }
  paintTab = seg('labTab', () => L.tab, setTab);
  seg('labSym', () => L.sym, v => { L.sym = v; if (L.tab === 'rp') openReplay(v, null); });
  seg('btDays', () => L.days, v => { L.days = +v; });
  seg('btView', () => L.view, v => { L.view = v; renderResults(); });
  seg('btTs', () => L.ts, v => { L.ts = +v; renderResults(); });
  const paintFilt = () => [...$('btFilt').children].forEach(b => { b.classList.toggle('on', !!L[b.dataset.f]); b.setAttribute('aria-pressed', !!L[b.dataset.f]); });
  $('btFilt').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; L[b.dataset.f] = !L[b.dataset.f]; paintFilt(); renderResults(); });
  paintFilt();
  seg('rpTf', () => rp.tf, v => { rp.tf = v; rpRender(true); });
  $('btRun').addEventListener('click', runBacktest);
  $('rpNext').addEventListener('click', () => step(1));
  $('rpNext12').addEventListener('click', () => step(12));
  $('rpBack').addEventListener('click', () => { if (rp.trade || rp.cur <= W5) return; rp.cur--; rpRender(true); });
  $('rpRand').addEventListener('click', () => { rp.trade = null; openReplay(L.sym, null); });
  $('rpPick').addEventListener('click', () => {
    if (rp.pick) { setPick(false); if (rp.draft) { rp.review = null; rp.draft = false; rpRender(false); paintReview(); } return; }
    if (rp.trade) return toast('ปิดไม้ฝึกที่เปิดอยู่ก่อน', 'err');
    rp.review = null; rp.draft = false; paintReview(); rpRender(false);
    setPick(true);
  });
  $('rvClose').addEventListener('click', () => { setPick(false); rp.review = null; rp.draft = false; paintReview(); rpRender(false); });
  $('rvRedo').addEventListener('click', () => { rp.review = null; rp.draft = false; paintReview(); rpRender(false); setPick(true); $('rpWrap').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  $('rvDir').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || !rp.draft) return;
    rp.review.dir = +b.dataset.k; rp.review.h1ok = h1Trend(rp.d, rp.review.entryT) === rp.review.dir;
    rpRender(false); paintReview();
  });
  $('rvSl').addEventListener('input', () => {
    if (!rp.draft) return;
    const v = parseFloat($('rvSl').value); rp.review.sl = v > 0 ? v : null; rpRender(false); paintReview();
  });
  $('rvSave').addEventListener('click', () => {
    const R = rp.review; if (!R || !rp.draft) return;
    if (R.exit == null) return toast('ยังไม่ได้กดจุดออก', 'err');
    if (R.sl != null && (R.dir === 1 ? R.sl >= R.entry : R.sl <= R.entry)) return toast(`SL ต้องอยู่${R.dir === 1 ? 'ต่ำกว่า' : 'สูงกว่า'}ราคาเข้าสำหรับ ${R.dir === 1 ? 'BUY' : 'SELL'}`, 'err');
    R.r = LB.outcome(R).r;
    rp.review = LB.upsert(R); rp.draft = false; $('rvSl').value = '';
    paintReview(); rpRender(false);
    toast('บันทึกจุดนี้แล้ว ติด label ต่อได้ด้านบน', 'ok');
  });
  $('rpPos').addEventListener('change', () => { if (rp.trade) { toast('ยกเลิกไม้ฝึกที่เปิดอยู่แล้ว เพราะกระโดดเวลา', 'info'); rp.trade = null; } stopPlay(); rp.cur = +$('rpPos').value; rpRender(true); });
  $('rpPlay').addEventListener('click', () => {
    if (rp.timer) return stopPlay();
    rp.lastKey = rp.E && rp.E.ready ? rp.E.key : null;
    rp.timer = setInterval(() => step(1), 450); $('rpPlay').innerHTML = PAUSE;
  });
  $('rpPlanBtn').addEventListener('click', () => enter(0, 'plan'));
  $('rpBuy').addEventListener('click', () => enter(1, 'manual'));
  $('rpSell').addEventListener('click', () => enter(-1, 'manual'));
  $('rpCancel').addEventListener('click', () => { rp.trade = null; rpRender(false); toast('ยกเลิกไม้ฝึกแล้ว', 'info'); });
  $('ppList').addEventListener('click', e => {
    const b = e.target.closest('.pp-view'); if (!b) return;
    if (rp.trade) return toast('มีไม้ฝึกเปิดอยู่ รอให้จบก่อน แล้วค่อยกดดูไม้เก่า', 'err');
    const p = practice[+b.dataset.n]; if (!p) return;
    review(practiceRec(p));
    requestAnimationFrame(() => $('rpReview').scrollIntoView({ behavior: 'smooth', block: 'start' }));
  });
  $('ppClear').addEventListener('click', () => {
    const keep = practice.splice(0); savePractice(); renderPractice();
    toast('ล้างประวัติฝึกแล้ว', 'info', false, { label: 'เลิกทำ', fn: () => { practice.push(...keep); savePractice(); renderPractice(); } });
  });
  document.addEventListener('keydown', e => {
    if (location.hash !== '#lab' || L.tab !== 'rp' || /INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); $('rpBack').click(); }
  });
  window.addEventListener('hashchange', () => { if (location.hash !== '#lab') stopPlay(); });
  $('rpPlay').innerHTML = PLAY;
  $('rpRR').value = 2;
  L.sym = D.cfg.view;
  [...$('labSym').children].forEach(x => x.classList.toggle('on', x.dataset.k === L.sym));
  renderPractice();
  setTab('bt');
  LB.onChange(() => { if (L.results && L.tab === 'bt') renderResults(); });
  window.SMCLab = { openReplay, runBacktest, review, results: () => L.results, explain };   // results/explain: for checking from the console
}
