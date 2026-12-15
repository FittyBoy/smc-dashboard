/* SMC Desk — trade journal + stats. Trades live in this browser (localStorage); CSV / JSON export for backup. */
{
  const D = window.SMCDesk;
  const { $, esc, fmt, toast, SYMS, NAMES } = D;
  const KEY = 'smc.journal';
  const CK = Object.keys(NAMES); // the 7 checklist steps
  const RES = { open: 'เปิดอยู่', tp: 'TP', sl: 'SL', be: 'เสมอตัว', manual: 'ปิดเอง' };
  const ICON_OK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  let trades = load();
  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } }
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(trades)); }
    catch (e) { toast(`บันทึกลงเครื่องไม่ได้: ${e.message} ลองส่งออกไฟล์สำรองไว้ก่อน`, 'err'); }
  }

  const dirOf = t => (t.side === 'BUY' ? 1 : -1);
  const rOf = t => { const risk = t.sl == null ? 0 : Math.abs(t.entry - t.sl); return t.exit == null || !risk ? null : (t.exit - t.entry) * dirOf(t) / risk; };
  const pnlCalc = t => (t.exit == null || !(t.lot > 0) ? null : Math.round((t.exit - t.entry) * dirOf(t) * t.lot * SYMS[t.sym].perLot() * 100) / 100);
  const full7 = t => CK.every(c => t.checks && t.checks[c]);
  const isClosed = t => t.res && t.res !== 'open';
  const thDay = ms => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);
  const when = iso => new Date(iso).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const signed = (x, d = 2) => (x == null ? '-' : `${x > 0 ? '+' : ''}${x.toLocaleString('en-US', { maximumFractionDigits: d })}`);

  // ---------- segmented controls ----------
  function segInit(id, onChange) {
    $(id).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; segSet(id, b.dataset.k); if (onChange) onChange(b.dataset.k); });
  }
  function segSet(id, v) { const el = $(id); el.dataset.v = v; [...el.children].forEach(x => x.classList.toggle('on', x.dataset.k === v)); }
  const segGet = id => $(id).dataset.v;

  // ---------- form ----------
  let editing = null, pnlTouched = false;
  $('jChecks').innerHTML = CK.map((c, i) =>
    `<label class="ck"><input type="checkbox" data-c="${c}"><i class="box">${ICON_OK}</i><span>${i + 1}. ${esc(NAMES[c])}</span></label>`).join('');

  function openForm(t) {
    editing = t.id || null; pnlTouched = t.pnl != null && t.pnl !== pnlCalc(t);
    $('jFormTitle').textContent = editing ? `แก้ไขไม้ ${when(t.opened)}` : 'บันทึกไม้ใหม่';
    segSet('jSym', t.sym || D.cfg.view); segSet('jSide', t.side || 'BUY'); segSet('jRes', t.res || 'open');
    const num = (id, v, d = 2) => ($(id).value = v == null || isNaN(v) ? '' : (+v).toFixed(d));
    num('jEntry', t.entry); num('jSl', t.sl); num('jTp', t.tp); num('jLot', t.lot);
    num('jExit', t.res === 'manual' ? t.exit : null); num('jPnl', t.pnl);
    $('jNote').value = t.note || '';
    [...$('jChecks').querySelectorAll('input')].forEach(x => (x.checked = !!(t.checks && t.checks[x.dataset.c])));
    $('jDel').hidden = !editing;
    $('jErr').hidden = true;
    $('jFormCard').hidden = false;
    $('jAdd').hidden = true;
    syncResult();
    $('jFormCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function closeForm() { $('jFormCard').hidden = true; $('jAdd').hidden = false; editing = null; }

  function readForm() {
    const n = id => { const v = parseFloat($(id).value); return isNaN(v) ? null : v; };
    const t = {
      sym: segGet('jSym'), side: segGet('jSide'), res: segGet('jRes'),
      entry: n('jEntry'), sl: n('jSl'), tp: n('jTp'), lot: n('jLot'),
      note: $('jNote').value.trim(),
      checks: Object.fromEntries([...$('jChecks').querySelectorAll('input')].map(x => [x.dataset.c, x.checked])),
    };
    t.exit = t.res === 'tp' ? t.tp : t.res === 'sl' ? t.sl : t.res === 'be' ? t.entry : t.res === 'manual' ? n('jExit') : null;
    return t;
  }
  // result section: exit price follows the result, P/L is calculated unless typed by hand
  function syncResult() {
    const t = readForm(), closed = t.res !== 'open';
    $('jExitWrap').hidden = t.res !== 'manual';
    $('jPnlWrap').hidden = !closed;
    if (closed && !pnlTouched) { const p = pnlCalc(t); $('jPnl').value = p == null ? '' : p.toFixed(2); }
    const r = closed ? rOf(t) : null;
    const unit = D.cfg.acct === 'cent' ? 'USC' : 'USD';
    $('jPnlHint').textContent = closed
      ? `หน่วย ${unit}${r != null ? ` ได้ ${signed(r, 2)}R` : ''}${t.lot > 0 ? '' : ' ใส่ lot เพื่อให้คำนวณกำไร/ขาดทุนให้'}`
      : '';
  }
  ['jEntry', 'jSl', 'jTp', 'jLot', 'jExit'].forEach(id => $(id).addEventListener('input', syncResult));
  $('jPnl').addEventListener('input', () => { pnlTouched = $('jPnl').value !== ''; });
  segInit('jSym'); segInit('jSide', syncResult); segInit('jRes', () => { pnlTouched = false; syncResult(); });

  function validate(t, old) {
    if (!(t.entry > 0)) return ['jEntry', 'ใส่ราคา Entry'];
    if (t.sl == null && old && old.mt5) return null;   // imported from MT5 without a stop: keep it as it was traded
    if (!(t.sl > 0)) return ['jSl', 'ใส่ราคา SL ทุกไม้ต้องมี SL'];
    if (t.side === 'BUY' && t.sl >= t.entry) return ['jSl', 'ไม้ BUY ต้องมี SL ต่ำกว่า Entry'];
    if (t.side === 'SELL' && t.sl <= t.entry) return ['jSl', 'ไม้ SELL ต้องมี SL สูงกว่า Entry'];
    if (t.tp != null && (t.tp - t.entry) * dirOf(t) <= 0) return ['jTp', `TP ต้องอยู่${t.side === 'BUY' ? 'สูง' : 'ต่ำ'}กว่า Entry`];
    if ((t.res === 'tp') && t.tp == null) return ['jTp', 'เลือกผลเป็น TP ต้องใส่ราคา TP ด้วย'];
    if (t.res === 'manual' && !(t.exit > 0)) return ['jExit', 'ใส่ราคาที่ปิดไม้'];
    return null;
  }
  $('jSave').addEventListener('click', () => {
    const t = readForm(), old = editing ? trades.find(x => x.id === editing) : null, bad = validate(t, old);
    if (bad) { $('jErr').textContent = bad[1]; $('jErr').hidden = false; $(bad[0]).focus(); return; }
    const pnlTyped = parseFloat($('jPnl').value);
    const rec = Object.assign(old || { id: `t${Date.now().toString(36)}`, opened: new Date().toISOString(), unit: D.cfg.acct === 'cent' ? 'USC' : 'USD' }, t);
    if (isClosed(rec)) {
      rec.pnl = isNaN(pnlTyped) ? pnlCalc(rec) : pnlTyped;
      rec.r = rOf(rec);
      rec.closed = rec.closed || new Date().toISOString();
    } else { rec.exit = null; rec.pnl = null; rec.r = null; rec.closed = null; }
    if (!old) trades.push(rec);
    persist(); closeForm(); render(); D.renderPanel();
    toast(old ? 'แก้ไขแล้ว' : 'บันทึกไม้แล้ว', 'ok');
  });
  $('jCancel').addEventListener('click', closeForm);
  $('jDel').addEventListener('click', () => {
    const i = trades.findIndex(x => x.id === editing); if (i < 0) return;
    const [gone] = trades.splice(i, 1);
    persist(); closeForm(); render(); D.renderPanel();
    toast('ลบไม้แล้ว', 'info', false, { label: 'เลิกทำ', fn: () => { trades.splice(i, 0, gone); persist(); render(); D.renderPanel(); } });
  });
  $('jAdd').addEventListener('click', () => openForm({}));

  // ---------- list + stats ----------
  let range = 'all', symF = 'all';
  segInit('jRange', v => { range = v; render(); }); segSet('jRange', 'all');
  segInit('jSymF', v => { symF = v; render(); }); segSet('jSymF', 'all');

  function filtered() {
    const since = range === 'all' ? 0 : Date.now() - (+range) * 86400e3;
    return trades.filter(t => new Date(t.opened).getTime() >= since && (symF === 'all' || t.sym === symF));
  }
  function render() {
    const list = filtered().sort((a, b) => b.opened.localeCompare(a.opened));
    const closed = list.filter(isClosed);
    const wins = closed.filter(t => (t.r ?? t.pnl) > 0), losses = closed.filter(t => (t.r ?? t.pnl) < 0);
    const decided = wins.length + losses.length;
    const rs = closed.map(t => t.r).filter(r => r != null);
    const avgR = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null;
    const byUnit = {};
    closed.forEach(t => { if (t.pnl != null) byUnit[t.unit || 'USC'] = (byUnit[t.unit || 'USC'] || 0) + t.pnl; });
    const real = list.filter(t => !t.quick && !t.mt5); // quick results and MT5 imports have no checklist
    const follow = real.length ? real.filter(full7).length / real.length : null;
    const wr = arr => { const w = arr.filter(t => (t.r ?? t.pnl) > 0).length, l = arr.filter(t => (t.r ?? t.pnl) < 0).length; return w + l ? { p: w / (w + l), n: w + l } : null; };
    const wFull = wr(closed.filter(full7)), wPart = wr(closed.filter(t => !t.quick && !t.mt5 && !full7(t)));

    const tile = (label, val, sub = '', cls = '') => `<div class="tile ${cls}"><small>${label}</small><b class="num">${val}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
    $('jStats').innerHTML = [
      tile('ไม้ที่ปิดแล้ว', closed.length, `เปิดอยู่ ${list.length - closed.length}`),
      tile('Winrate', decided ? `${Math.round(wins.length / decided * 100)}%` : '-', `ชนะ ${wins.length} แพ้ ${losses.length}`),
      tile('R เฉลี่ยต่อไม้', avgR == null ? '-' : `${signed(avgR, 2)}R`, 'มากกว่า 0 คือระบบยังได้เปรียบ', avgR == null ? '' : avgR >= 0 ? 'pos' : 'neg'),
      tile('กำไร/ขาดทุนรวม', Object.keys(byUnit).length ? Object.entries(byUnit).map(([u, v]) => `${signed(v)} ${u}`).join('<br>') : '-', '', Object.values(byUnit).reduce((a, b) => a + b, 0) >= 0 ? 'pos' : 'neg'),
      tile('ทำครบ 7 ข้อ', follow == null ? '-' : `${Math.round(follow * 100)}%`, 'ของไม้ทั้งหมด'),
    ].join('');
    let insight;
    if (closed.length < 20) insight = `ปิดไปแล้ว ${closed.length} ไม้ ต้องมีอย่างน้อย 20 ไม้ ตัวเลขพวกนี้ถึงเริ่มเชื่อได้`;
    else if (wFull && wPart) insight = `ไม้ที่ทำครบ 7 ข้อชนะ ${Math.round(wFull.p * 100)}% (${wFull.n} ไม้) ไม้ที่ข้ามบางข้อชนะ ${Math.round(wPart.p * 100)}% (${wPart.n} ไม้)`;
    else insight = 'ทำต่อไปเรื่อยๆ แล้วระบบจะเทียบไม้ที่ทำครบ 7 ข้อกับไม้ที่ข้ามบางข้อให้';
    $('jInsight').textContent = insight;

    curve(closed);
    byTime(closed);
    $('jEmpty').hidden = list.length > 0;
    $('jList').innerHTML = list.map(t => {
      const miss = CK.filter(c => !(t.checks && t.checks[c])).map(c => NAMES[c]);
      const res = t.res || 'open';
      const tone = !isClosed(t) ? '' : (t.r ?? t.pnl) > 0 ? 'pos' : (t.r ?? t.pnl) < 0 ? 'neg' : '';
      if (t.quick) return `<li><button class="jt" data-id="${esc(t.id)}">
        <span class="jt-top"><span class="badge">ผลเร็ว</span><b>${esc(SYMS[t.sym]?.short || t.sym)}</b><span class="mute">${when(t.opened)}</span></span>
        <span class="jt-bot"><b class="num ${tone}">${signed(t.pnl)} ${esc(t.unit || '')}</b></span></button></li>`;
      return `<li><button class="jt" data-id="${esc(t.id)}">
        <span class="jt-top"><span class="badge ${t.side === 'BUY' ? 'buy' : 'sell'}">${t.side}</span><b>${esc(SYMS[t.sym]?.short || t.sym)}</b><span class="mute">${when(t.opened)}</span><span class="res ${res} ${tone}">${RES[res]}</span></span>
        <span class="jt-mid num">Entry ${fmt(t.entry)}  SL ${fmt(t.sl)}${t.tp != null ? `  TP ${fmt(t.tp)}` : ''}${t.lot ? `  ${(+t.lot).toFixed(2)} lot` : ''}</span>
        <span class="jt-bot">${isClosed(t) ? `<b class="num ${tone}">${signed(t.pnl)} ${esc(t.unit || '')}</b>${t.r != null ? `<span class="num">${signed(t.r, 2)}R</span>` : ''}` : ''}${t.mt5 && !CK.some(c => t.checks && t.checks[c]) ? '<span class="tag">จาก MT5</span>' : `<span class="tag ${miss.length ? 'miss' : 'full'}">${miss.length ? `ข้าม: ${esc(miss.join(', '))}` : 'ครบ 7 ข้อ'}</span>`}</span>
        ${t.note ? `<span class="jt-note">${esc(t.note)}</span>` : ''}
      </button></li>`;
    }).join('');
  }
  $('jList').addEventListener('click', e => {
    const b = e.target.closest('.jt'); if (!b) return;
    const i = trades.findIndex(x => x.id === b.dataset.id); if (i < 0) return;
    if (!trades[i].quick) return openForm(trades[i]);
    const [gone] = trades.splice(i, 1); persist(); render(); D.renderPanel(); // a quick result has nothing to edit: tapping removes it
    toast(`ลบผลเร็ว ${signed(gone.pnl)} ${gone.unit} แล้ว`, 'info', false, { label: 'เลิกทำ', fn: () => { trades.splice(i, 0, gone); persist(); render(); D.renderPanel(); } });
  });

  // cumulative R curve (unit-free, so cent and standard trades can share one line)
  let ch = null, line = null;
  function curve(closed) {
    const pts = closed.filter(t => t.r != null && t.closed).sort((a, b) => a.closed.localeCompare(b.closed));
    $('jCurveWrap').hidden = pts.length < 2;
    if (pts.length < 2) return;
    if (!ch) {
      ch = LightweightCharts.createChart($('jCurve'), {
        autoSize: true,
        layout: { background: { color: '#111c3f' }, textColor: '#c9d3ee', fontFamily: '"Leelawadee UI","Segoe UI",sans-serif' },
        grid: { vertLines: { visible: false }, horzLines: { color: '#1d2a57' } },
        rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, timeVisible: true },
        handleScroll: false, handleScale: false, crosshair: { mode: 0 },
      });
      line = ch.addBaselineSeries({ baseValue: { type: 'price', price: 0 }, topLineColor: '#2fd99a', topFillColor1: 'rgba(20,176,122,.3)', topFillColor2: 'rgba(20,176,122,.02)', bottomLineColor: '#ff4f7f', bottomFillColor1: 'rgba(228,0,70,.02)', bottomFillColor2: 'rgba(228,0,70,.3)', lineWidth: 2, priceFormat: { type: 'custom', formatter: v => `${v.toFixed(1)}R` } });
    }
    let sum = 0, last = 0;
    const data = pts.map(t => {
      sum += t.r;
      let time = Math.floor(new Date(t.closed).getTime() / 1000) + 7 * 3600;
      if (time <= last) time = last + 1;
      last = time;
      return { time, value: Math.round(sum * 100) / 100 };
    });
    data.unshift({ time: data[0].time - 60, value: 0 }); // curve starts at 0R
    line.setData(data);
    ch.timeScale().fitContent();
  }

  // ---------- results by time of day (Thai), next to the backtest's finding about the New York killzone ----------
  function byTime(closed) {
    const unit = D.cfg.acct === 'cent' ? 'USC' : 'USD';
    const list = closed.filter(t => t.opened && (t.r ?? t.pnl) != null && (t.unit || 'USC') === unit);
    $('jTimeWrap').hidden = list.length < 5;
    if (list.length < 5) return;
    const hourTH = t => new Date(new Date(t.opened).getTime() + 7 * 3600e3).getUTCHours();
    const groups = [];
    for (let h = 0; h < 24; h += 3) groups.push([`${String(h).padStart(2, '0')}:00–${String(h + 3).padStart(2, '0')}:00`, list.filter(t => hourTH(t) >= h && hourTH(t) < h + 3), false]);
    groups.push(['ช่วง NY killzone', list.filter(t => SMCDraw.kzName(new Date(t.opened).getTime() / 1000) === 'New York'), true]);
    $('jTime').innerHTML = `<thead><tr><th>เวลาเข้า (ไทย)</th><th>ไม้</th><th>Winrate</th><th>รวม ${unit}</th><th>เฉลี่ย</th></tr></thead><tbody>${groups.filter(([, a]) => a.length).map(([n, a, ny]) => {
      const w = a.filter(t => (t.r ?? t.pnl) > 0).length, l = a.filter(t => (t.r ?? t.pnl) < 0).length, tot = a.reduce((x, t) => x + (t.pnl || 0), 0);
      return `<tr class="${ny ? 'cur' : ''}"><th scope="row">${n}</th><td>${a.length}</td><td>${w + l ? Math.round(w / (w + l) * 100) + '%' : '-'}</td><td class="${tot >= 0 ? 'pos' : 'neg'}">${signed(tot)}</td><td>${signed(tot / a.length)}</td></tr>`;
    }).join('')}</tbody>`;
  }

  // ---------- import closed positions from an MT5 report (desktop MT5: History > right click > Report > HTML) ----------
  // The Positions table: open time, position, symbol, type, volume, price, S/L, T/P, close time, price, commission, swap, profit.
  // Rows are found by their shape (two date-times, buy/sell, a price after the second time), so headers in any language work.
  const DT = /^(\d{4})\.(\d{2})\.(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;
  const num = x => { const v = parseFloat(String(x ?? '').replace(/[\s ]/g, '')); return isNaN(v) ? null : v; };
  function decode(buf) {
    const b = new Uint8Array(buf);
    if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(b);
    if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(b);
    let z = 0; for (let i = 1; i < Math.min(b.length, 400); i += 2) if (b[i] === 0) z++;
    return new TextDecoder(z > 100 ? 'utf-16le' : 'utf-8').decode(b);   // UTF-16 without a BOM: every other byte is 0
  }
  function rowsOf(text) {
    if (/<t[dr][\s>]/i.test(text)) {
      const doc = new DOMParser().parseFromString(text, 'text/html');
      return [...doc.querySelectorAll('tr')].map(tr => [...tr.children].filter(td => !td.classList.contains('hidden')).map(td => td.textContent.trim()));
    }
    return text.split(/\r?\n/).map(line => line.split(line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',').map(x => x.trim().replace(/^"|"$/g, '')));
  }
  function parseMT5(text, tz) {
    const at = m => new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) - tz * 3600e3).toISOString();
    const out = [], skipped = new Set();
    for (const c of rowsOf(text)) {
      const a = c.findIndex(x => DT.test(x)); if (a < 0) continue;
      const b = c.findIndex((x, i) => i > a + 3 && DT.test(x)); if (b < 0) continue;
      const type = (c[a + 3] || '').toLowerCase(); if (type !== 'buy' && type !== 'sell') continue;
      const entry = num(c[a + 5]), exit = num(c[b + 1]), lot = num(String(c[a + 4]).split('/')[0]);
      if (!(entry > 0) || !(exit > 0) || !(lot > 0)) continue;   // the Orders table has a state ("filled") after its second time
      const symRaw = c[a + 2] || '', up = symRaw.toUpperCase(), sym = /XAU|GOLD/.test(up) ? 'XAU' : /BTC/.test(up) ? 'BTC' : null;
      if (!sym) { skipped.add(symRaw); continue; }
      const money = c.slice(b + 2).map(num).filter(v => v != null);   // commission, swap, profit (and fee in some builds)
      const sl = num(c[a + 6]) || null, tp = num(c[a + 7]) || null, side = type === 'buy' ? 'BUY' : 'SELL', risk = sl ? Math.abs(entry - sl) : 0;
      const near = p => p && Math.abs(exit - p) <= Math.max(risk * 0.03, sym === 'XAU' ? 0.05 : 5);
      const t = { id: `m${c[a + 1] || at(DT.exec(c[a])) + side}`, mt5: true, sym, side, entry, sl, tp, lot, exit, res: near(sl) ? 'sl' : near(tp) ? 'tp' : 'manual',
        pnl: Math.round(money.reduce((x, v) => x + v, 0) * 100) / 100, opened: at(DT.exec(c[a])), closed: at(DT.exec(c[b])), unit: D.cfg.acct === 'cent' ? 'USC' : 'USD', note: '', checks: {} };
      t.r = rOf(t);
      out.push(t);
    }
    return { trades: out, skipped: [...skipped] };
  }
  $('jMt5Tz').value = D.cfg.mt5Tz;
  $('jMt5Tz').addEventListener('change', () => { D.cfg.mt5Tz = num($('jMt5Tz').value) || 0; D.save(); });
  $('jMt5').addEventListener('click', () => $('jMt5File').click());
  $('jMt5File').addEventListener('change', async () => {
    const f = $('jMt5File').files[0]; $('jMt5File').value = '';
    if (!f) return;
    try {
      const { trades: inc, skipped } = parseMT5(decode(await f.arrayBuffer()), +D.cfg.mt5Tz || 0);
      if (!inc.length) throw new Error(skipped.length ? `มีแต่ ${skipped.join(', ')} ซึ่งไม่ใช่ทองหรือ BTC` : 'ไม่เจอตาราง Positions ในไฟล์');
      const have = new Set(trades.map(t => t.id)), add = inc.filter(t => !have.has(t.id));
      trades.push(...add); persist(); render(); D.renderPanel();
      toast(`นำเข้าจาก MT5 แล้ว ${add.length} ไม้${inc.length > add.length ? ` (ข้าม ${inc.length - add.length} ไม้ที่มีอยู่แล้ว)` : ''}${skipped.length ? ` ข้ามสัญลักษณ์อื่น: ${skipped.join(', ')}` : ''}`, 'ok',
        false, add.length ? { label: 'เลิกทำ', fn: () => { const ids = new Set(add.map(t => t.id)); trades = trades.filter(t => !ids.has(t.id)); persist(); render(); D.renderPanel(); } } : null);
    } catch (e) { toast(`อ่านรายงาน MT5 ไม่ได้: ${e.message} ใช้ MT5 บนคอม: History > คลิกขวา > Report > HTML`, 'err'); }
  });

  // ---------- export / import ----------
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const stamp = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  $('jCsv').addEventListener('click', () => {
    if (!trades.length) return toast('ยังไม่มีไม้ให้ส่งออก', 'err');
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['เปิด', 'ปิด', 'ตลาด', 'ฝั่ง', 'Entry', 'SL', 'TP', 'Lot', 'ผล', 'ราคาปิด', 'กำไร/ขาดทุน', 'หน่วย', 'R', 'ครบ 7 ข้อ', 'ข้อที่ข้าม', 'บันทึก'];
    const rows = trades.slice().sort((a, b) => a.opened.localeCompare(b.opened)).map(t => [
      when(t.opened), t.closed ? when(t.closed) : '', t.sym, t.side, t.entry, t.sl, t.tp, t.lot, RES[t.res || 'open'], t.exit, t.pnl, t.unit, t.r == null ? '' : t.r.toFixed(2),
      full7(t) ? 'ใช่' : 'ไม่', CK.filter(c => !(t.checks && t.checks[c])).map(c => NAMES[c]).join(' / '), t.note,
    ]);
    download(`smc-journal-${stamp()}.csv`, '﻿' + [head, ...rows].map(r => r.map(q).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
    toast('ส่งออก CSV แล้ว เปิดด้วย Excel ได้', 'ok');
  });
  $('jBackup').addEventListener('click', () => {
    download(`smc-journal-backup-${stamp()}.json`, JSON.stringify({ app: 'smc-desk', v: 1, trades }, null, 1), 'application/json');
    toast('สำรองข้อมูลแล้ว เก็บไฟล์นี้ไว้เผื่อเปลี่ยนเครื่อง', 'ok');
  });
  $('jRestore').addEventListener('click', () => $('jFile').click());
  $('jFile').addEventListener('change', async () => {
    const f = $('jFile').files[0]; $('jFile').value = '';
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      const inc = Array.isArray(d) ? d : d.trades;
      if (!Array.isArray(inc)) throw new Error('ไม่พบรายการไม้ในไฟล์');
      const have = new Set(trades.map(t => t.id));
      const add = inc.filter(t => t && t.id && t.opened && !have.has(t.id));
      trades.push(...add); persist(); render(); D.renderPanel();
      toast(`กู้คืนแล้ว เพิ่ม ${add.length} ไม้ (ข้าม ${inc.length - add.length} ไม้ที่มีอยู่แล้ว)`, 'ok');
    } catch (e) { toast(`อ่านไฟล์ไม่ได้: ${e.message} ต้องเป็นไฟล์ .json ที่ได้จากปุ่มสำรองข้อมูล`, 'err'); }
  });

  // ---------- public ----------
  window.SMCJournal = {
    newFrom(pre) { location.hash = '#journal'; openForm(pre || {}); },
    // today (Thai day): money won/lost in the account's unit and number of losing trades
    today() {
      const day = thDay(Date.now()), unit = D.cfg.acct === 'cent' ? 'USC' : 'USD';
      const list = trades.filter(t => isClosed(t) && t.closed && thDay(new Date(t.closed).getTime()) === day);
      return { pnl: Math.round(list.filter(t => (t.unit || 'USC') === unit).reduce((a, t) => a + (t.pnl || 0), 0) * 100) / 100,
        losses: list.filter(t => (t.r ?? t.pnl) < 0).length };
    },
    // a closed trade with only its result, for scalps that are not worth a full entry
    addQuick(pnl, sym) {
      const now = new Date().toISOString();
      trades.push({ id: `q${Date.now().toString(36)}`, quick: true, sym, res: 'manual', pnl, r: null, opened: now, closed: now, unit: D.cfg.acct === 'cent' ? 'USC' : 'USD' });
      persist(); render(); D.renderPanel();
    },
    undoQuick() { const i = trades.map(t => !!t.quick).lastIndexOf(true); if (i >= 0) { trades.splice(i, 1); persist(); render(); D.renderPanel(); } },
    parseMT5,   // for checking from the console
    lossesToday() {
      const today = thDay(Date.now());
      return trades.filter(t => isClosed(t) && t.closed && thDay(new Date(t.closed).getTime()) === today && (t.r ?? t.pnl) < 0).length;
    },
  };
  window.addEventListener('hashchange', () => { if (location.hash === '#journal') render(); });
  render();
  D.renderPanel();
}
