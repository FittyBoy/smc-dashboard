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
  const rOf = t => { const risk = Math.abs(t.entry - t.sl); return t.exit == null || !risk ? null : (t.exit - t.entry) * dirOf(t) / risk; };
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

  function validate(t) {
    if (!(t.entry > 0)) return ['jEntry', 'ใส่ราคา Entry'];
    if (!(t.sl > 0)) return ['jSl', 'ใส่ราคา SL ทุกไม้ต้องมี SL'];
    if (t.side === 'BUY' && t.sl >= t.entry) return ['jSl', 'ไม้ BUY ต้องมี SL ต่ำกว่า Entry'];
    if (t.side === 'SELL' && t.sl <= t.entry) return ['jSl', 'ไม้ SELL ต้องมี SL สูงกว่า Entry'];
    if (t.tp != null && (t.tp - t.entry) * dirOf(t) <= 0) return ['jTp', `TP ต้องอยู่${t.side === 'BUY' ? 'สูง' : 'ต่ำ'}กว่า Entry`];
    if ((t.res === 'tp') && t.tp == null) return ['jTp', 'เลือกผลเป็น TP ต้องใส่ราคา TP ด้วย'];
    if (t.res === 'manual' && !(t.exit > 0)) return ['jExit', 'ใส่ราคาที่ปิดไม้'];
    return null;
  }
  $('jSave').addEventListener('click', () => {
    const t = readForm(), bad = validate(t);
    if (bad) { $('jErr').textContent = bad[1]; $('jErr').hidden = false; $(bad[0]).focus(); return; }
    const old = editing ? trades.find(x => x.id === editing) : null;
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
    const follow = list.length ? list.filter(full7).length / list.length : null;
    const wr = arr => { const w = arr.filter(t => (t.r ?? t.pnl) > 0).length, l = arr.filter(t => (t.r ?? t.pnl) < 0).length; return w + l ? { p: w / (w + l), n: w + l } : null; };
    const wFull = wr(closed.filter(full7)), wPart = wr(closed.filter(t => !full7(t)));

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
    $('jEmpty').hidden = list.length > 0;
    $('jList').innerHTML = list.map(t => {
      const miss = CK.filter(c => !(t.checks && t.checks[c])).map(c => NAMES[c]);
      const res = t.res || 'open';
      const tone = !isClosed(t) ? '' : (t.r ?? t.pnl) > 0 ? 'pos' : (t.r ?? t.pnl) < 0 ? 'neg' : '';
      return `<li><button class="jt" data-id="${esc(t.id)}">
        <span class="jt-top"><span class="badge ${t.side === 'BUY' ? 'buy' : 'sell'}">${t.side}</span><b>${esc(SYMS[t.sym]?.short || t.sym)}</b><span class="mute">${when(t.opened)}</span><span class="res ${res} ${tone}">${RES[res]}</span></span>
        <span class="jt-mid num">Entry ${fmt(t.entry)}  SL ${fmt(t.sl)}${t.tp != null ? `  TP ${fmt(t.tp)}` : ''}${t.lot ? `  ${(+t.lot).toFixed(2)} lot` : ''}</span>
        <span class="jt-bot">${isClosed(t) ? `<b class="num ${tone}">${signed(t.pnl)} ${esc(t.unit || '')}</b><span class="num">${signed(t.r, 2)}R</span>` : ''}<span class="tag ${miss.length ? 'miss' : 'full'}">${miss.length ? `ข้าม: ${esc(miss.join(', '))}` : 'ครบ 7 ข้อ'}</span></span>
        ${t.note ? `<span class="jt-note">${esc(t.note)}</span>` : ''}
      </button></li>`;
    }).join('');
  }
  $('jList').addEventListener('click', e => { const b = e.target.closest('.jt'); if (!b) return; const t = trades.find(x => x.id === b.dataset.id); if (t) openForm(t); });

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
    lossesToday() {
      const today = thDay(Date.now());
      return trades.filter(t => isClosed(t) && t.closed && thDay(new Date(t.closed).getTime()) === today && (t.r ?? t.pnl) < 0).length;
    },
  };
  window.addEventListener('hashchange', () => { if (location.hash === '#journal') render(); });
  render();
  D.renderPanel();
}
