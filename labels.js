/* SMC Desk — trade labels.
 * A label = one trade's entry/exit points plus the trader's own judgement:
 *   src 'engine'  a setup the backtest found (entry at the OB edge, exit at TP or SL)
 *   src 'manual'  entry and exit clicked by hand on the replay chart
 * Judgement: decision (take = "would really take it" / skip), reason tags, free note.
 * Stored in this browser (localStorage smc.labels). Export CSV / JSON backup, import JSON (merged by id). */
{
  const D = window.SMCDesk, { $, esc, fmt, toast, SYMS } = D;
  const KEY = 'smc.labels';
  const TAGS = ['ตามระบบเป๊ะ', 'OB สวย', 'sweep ชัด', 'สวน 1H', 'นอก killzone', 'OB ไม่ชัด', 'RR น้อย', 'ใกล้ข่าว', 'ราคาวิ่งแรง', 'เข้าช้า'];
  const DEC = { take: 'เข้าจริง', skip: 'ไม่เข้า' };
  const RES = { tp: 'TP', sl: 'SL', open: 'ยังไม่จบ', manual: 'กดเอง' };
  const when = t => new Date(t * 1000).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const signed = (x, d = 2) => (x == null ? '-' : `${x > 0 ? '+' : ''}${x.toFixed(d)}`);
  const pct = x => (x == null ? '-' : `${Math.round(x * 100)}%`);

  let list = (() => { try { const a = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(a) ? a : []; } catch { return []; } })();
  const subs = [];
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(list)); return true; }
    catch (e) { toast(`บันทึก label ไม่ได้: ${e.message} พื้นที่เบราว์เซอร์อาจเต็ม ลอง export แล้วลบของเก่า`, 'err'); return false; }
  }
  const changed = () => subs.forEach(f => { try { f(); } catch (e) { console.warn(e); } });

  // ---------- records ----------
  const engineId = s => `e|${s.k}|${s.t}|${s.dir}`;
  function fromSig(s) { // a backtest result -> label record (without the trader's fields)
    const dp = s.k === 'XAU' ? 100 : 10, q = x => (x == null ? null : Math.round(x * dp) / dp);   // broker-style precision
    return {
      id: engineId(s), src: 'engine', k: s.k, tf: '5m', dir: s.dir, entryT: s.t, entry: q(s.entry), sl: q(s.sl), tp: q(s.tp),
      exitT: s.exitT, exit: q(s.res === 'tp' ? s.tp : s.res === 'sl' ? s.sl : s.exit ?? null), res: s.res === 'time' ? 'manual' : s.res, r: s.r, rr: s.rr,   // 'time' = closed by the time stop
      kz: s.kz || null, h1ok: !!s.h1ok, score: 7,
    };
  }
  // money result per 1 unit of price (e.g. +3.20 = price moved $3.20 in the trade's favour) and R when an SL is known
  function outcome(rec) {
    if (rec.exit == null) return { move: null, r: null };
    const move = (rec.exit - rec.entry) * rec.dir, risk = rec.sl == null ? 0 : Math.abs(rec.entry - rec.sl);
    return { move, r: risk > 0 ? move / risk : null };
  }
  const get = id => list.find(x => x.id === id) || null;
  function upsert(rec, patch) { // saving the engine data again keeps decision / tags / note
    const now = new Date().toISOString();
    let cur = get(rec.id);
    if (!cur) { cur = { decision: null, tags: [], note: '', created: now, ...rec }; list.push(cur); }
    else Object.assign(cur, rec);
    if (patch) Object.assign(cur, patch);
    cur.updated = now;
    persist(); changed();
    return cur;
  }
  function saveMany(recs) {
    let add = 0;
    const now = new Date().toISOString();
    for (const r of recs) { const c = get(r.id); if (c) Object.assign(c, r); else { list.push({ decision: null, tags: [], note: '', created: now, updated: now, ...r }); add++; } }
    persist(); changed();
    return add;
  }
  function remove(id) {
    const i = list.findIndex(x => x.id === id); if (i < 0) return;
    const [old] = list.splice(i, 1); persist(); changed();
    toast('ลบ label แล้ว', 'info', false, { label: 'เลิกทำ', fn: () => { list.push(old); persist(); changed(); } });
  }

  // ---------- inline editor (decision + tags + note) ----------
  const bases = new Map(); // records shown in an editor but maybe not saved yet (engine trades)
  function editorHTML(rec) {
    bases.set(rec.id, rec);
    const cur = get(rec.id) || { decision: null, tags: [], note: '' };
    return `<div class="lb-ed" data-lid="${esc(rec.id)}">
      <div class="lb-row"><span class="lb-k">ถ้าเจอจริงจะ</span>
        ${Object.entries(DEC).map(([k, v]) => `<button type="button" class="chip dec ${cur.decision === k ? 'on' : ''}" data-dec="${k}"><i></i>${v}</button>`).join('')}</div>
      <div class="lb-row lb-tags">${TAGS.map(t => `<button type="button" class="chip ${cur.tags.includes(t) ? 'on' : ''}" data-tag="${esc(t)}"><i></i>${esc(t)}</button>`).join('')}</div>
      <textarea rows="1" data-note placeholder="โน้ต เช่น ทำไมถึงเข้า/ไม่เข้า">${esc(cur.note || '')}</textarea>
      <span class="lb-saved">${get(rec.id) ? 'บันทึกแล้ว' : 'ยังไม่ได้บันทึก กดเลือกอะไรก็ได้เพื่อบันทึก'}</span>
    </div>`;
  }
  function summary(rec) {
    const c = get(rec.id);
    if (!c) return '';
    const bits = [c.decision ? DEC[c.decision] : null, ...c.tags.slice(0, 3), c.tags.length > 3 ? `+${c.tags.length - 3}` : null].filter(Boolean);
    return bits.length ? `<span class="lb-sum">${bits.map(esc).join(' · ')}</span>` : '<span class="lb-sum mute">บันทึกแล้ว ยังไม่ติด label</span>';
  }
  function edSave(el, patch) {
    const id = el.dataset.lid, base = get(id) || bases.get(id);
    if (!base) return;
    upsertQuiet(base, patch, el);
    el.querySelector('.lb-saved').textContent = 'บันทึกแล้ว';
  }
  // editor saves must not re-render the list under the user's fingers: save, then refresh only this item's summary
  function upsertQuiet(rec, patch, el) {
    const now = new Date().toISOString();
    let cur = get(rec.id);
    if (!cur) { cur = { decision: null, tags: [], note: '', created: now, ...rec }; list.push(cur); }
    Object.assign(cur, patch); cur.updated = now;
    persist();
    const li = el && el.closest('li');
    if (li) {
      const old = li.querySelector('.lb-sum'), html = summary(cur), tmp = document.createElement('span');
      tmp.innerHTML = html;
      if (old) old.replaceWith(tmp.firstChild); else { const act = li.querySelector('.lb-act'); if (act) act.before(tmp.firstChild); }
    }
  }
  document.addEventListener('click', e => {
    const el = e.target.closest('.lb-ed'); if (!el) return;
    const dec = e.target.closest('[data-dec]'), tag = e.target.closest('[data-tag]');
    const cur = get(el.dataset.lid) || { decision: null, tags: [] };
    if (dec) {
      const v = cur.decision === dec.dataset.dec ? null : dec.dataset.dec;
      el.querySelectorAll('[data-dec]').forEach(b => b.classList.toggle('on', b.dataset.dec === v));
      edSave(el, { decision: v });
    } else if (tag) {
      const t = tag.dataset.tag, tags = cur.tags.includes(t) ? cur.tags.filter(x => x !== t) : [...cur.tags, t];
      tag.classList.toggle('on', tags.includes(t));
      edSave(el, { tags });
    }
  });
  let noteT = null;
  document.addEventListener('input', e => {
    if (!e.target.matches('.lb-ed textarea[data-note]')) return;
    const el = e.target.closest('.lb-ed'), v = e.target.value;
    clearTimeout(noteT); noteT = setTimeout(() => edSave(el, { note: v.trim() }), 500);
  });

  // ---------- label tab ----------
  let filter = 'all';
  function groupStats(arr) {
    const c = arr.map(x => outcome(x).r ?? x.r).filter(r => r != null);
    const w = c.filter(r => r > 0).length, tot = c.reduce((a, r) => a + r, 0);
    return { n: arr.length, nr: c.length, wr: c.length ? w / c.length : null, avg: c.length ? tot / c.length : null };
  }
  function render() {
    if (!$('lbList')) return;
    const eng = list.filter(x => x.src === 'engine'), man = list.filter(x => x.src === 'manual');
    const tile = (label, val, sub = '', cls = '') => `<div class="tile ${cls}"><small>${label}</small><b class="num">${val}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
    const decided = list.filter(x => x.decision).length;
    $('lbTiles').innerHTML = [
      tile('label ทั้งหมด', list.length, `ระบบ ${eng.length} กดเอง ${man.length}`),
      tile('ตัดสินแล้ว', decided, `เข้าจริง ${list.filter(x => x.decision === 'take').length} ไม่เข้า ${list.filter(x => x.decision === 'skip').length}`),
      tile('ติดเหตุผลแล้ว', list.filter(x => x.tags.length || x.note).length, 'มีป้ายหรือโน้ต'),
    ].join('');
    // does the trader's own filter help? compare engine trades they would take vs skip
    const take = groupStats(eng.filter(x => x.decision === 'take')), skip = groupStats(eng.filter(x => x.decision === 'skip')), none = groupStats(eng.filter(x => !x.decision));
    const row = (n, s) => `<tr><th scope="row">${n}</th><td>${s.nr}</td><td>${pct(s.wr)}</td><td class="${(s.avg || 0) >= 0 ? 'pos' : 'neg'}">${s.avg == null ? '-' : signed(s.avg) + 'R'}</td></tr>`;
    $('lbCmp').innerHTML = `<thead><tr><th>ไม้จากระบบ</th><th>จบแล้ว</th><th>Winrate</th><th>R เฉลี่ย</th></tr></thead><tbody>${row('ที่คุณจะเข้าจริง', take)}${row('ที่คุณจะไม่เข้า', skip)}${row('ยังไม่ตัดสิน', none)}</tbody>`;
    $('lbInsight').textContent = take.nr + skip.nr < 20
      ? `ตัดสินไม้จากระบบแล้ว ${take.nr + skip.nr} ไม้ที่จบผล ต้องมีสัก 20 ไม้ขึ้นไป ถึงจะเริ่มบอกได้ว่าการเลือกเข้า/ไม่เข้าของคุณช่วยให้ผลดีขึ้นไหม`
      : take.avg > (skip.avg ?? -Infinity)
        ? `ไม้ที่คุณเลือกเข้าได้ R เฉลี่ย ${signed(take.avg)}R ดีกว่าไม้ที่ไม่เข้า (${signed(skip.avg)}R) การกรองของคุณช่วยได้ ลองดูว่าป้ายไหนแยกไม้ดีกับไม้เสียได้ชัดที่สุด`
        : `ไม้ที่คุณเลือกเข้า (${signed(take.avg)}R) ยังไม่ดีกว่าไม้ที่ไม่เข้า (${signed(skip.avg)}R) เหตุผลที่ใช้กรองอาจยังไม่ช่วย ลองดูตารางป้ายด้านล่าง`;
    // per tag
    const tagRows = TAGS.map(t => [t, groupStats(list.filter(x => x.tags.includes(t)))]).filter(([, s]) => s.n);
    $('lbTagWrap').hidden = !tagRows.length;
    $('lbTags').innerHTML = `<thead><tr><th>ป้าย</th><th>จำนวน</th><th>จบแล้ว</th><th>Winrate</th><th>R เฉลี่ย</th></tr></thead><tbody>${tagRows.map(([t, s]) =>
      `<tr><th scope="row">${esc(t)}</th><td>${s.n}</td><td>${s.nr}</td><td>${pct(s.wr)}</td><td class="${(s.avg || 0) >= 0 ? 'pos' : 'neg'}">${s.avg == null ? '-' : signed(s.avg) + 'R'}</td></tr>`).join('')}</tbody>`;
    // list
    const show = list.filter(x => filter === 'all' || x.src === filter).sort((a, b) => b.entryT - a.entryT);
    $('lbEmpty').hidden = list.length > 0;
    $('lbList').innerHTML = show.slice(0, 200).map(x => {
      const o = outcome(x), r = o.r ?? x.r;
      return `<li class="bt" data-id="${esc(x.id)}">
        <span class="jt-top"><span class="badge ${x.dir === 1 ? 'buy' : 'sell'}">${x.dir === 1 ? 'BUY' : 'SELL'}</span>
          <b>${esc(SYMS[x.k] ? SYMS[x.k].short : x.k)}</b><span class="mute">${when(x.entryT)} · ${x.src === 'engine' ? 'จากระบบ' : `กดเอง (${x.tf})`}</span>
          <span class="res ${r > 0 ? 'pos' : r < 0 ? 'neg' : ''}">${RES[x.res] || ''}${r != null ? ` ${signed(r, 1)}R` : o.move != null ? ` ${signed(o.move)}` : ''}</span></span>
        <span class="jt-mid num">เข้า ${fmt(x.entry)}${x.exit != null ? `  ออก ${fmt(x.exit)}${x.exitT ? ` (${when(x.exitT)})` : ''}` : ''}${x.sl != null ? `  SL ${fmt(x.sl)}` : ''}${x.tp != null ? `  TP ${fmt(x.tp)}` : ''}</span>
        <span class="jt-bot">${summary(x)}<span class="lb-act"><button class="btn sm" data-act="chart">ดูในกราฟ</button><button class="btn sm" data-act="edit">แก้ label</button><button class="btn sm danger" data-act="del">ลบ</button></span></span>
        <div class="lb-slot" hidden></div>
      </li>`;
    }).join('') || (list.length ? '<li class="note">ไม่มี label ในกลุ่มนี้</li>' : '');
    $('lbMore').hidden = show.length <= 200;
    $('lbMore').textContent = `แสดง 200 จาก ${show.length} รายการล่าสุด ดูทั้งหมดได้จากไฟล์ CSV`;
    $('lbCsv').disabled = $('lbJson').disabled = !list.length;
  }
  function bindTab() {
    if (!$('lbList')) return;
    const fl = $('lbFilter'), paint = () => [...fl.children].forEach(b => b.classList.toggle('on', b.dataset.k === filter));
    fl.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.k; paint(); render(); });
    paint();
    $('lbList').addEventListener('click', e => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      const li = b.closest('li'), x = get(li.dataset.id); if (!x) return;
      if (b.dataset.act === 'chart') window.SMCLab.review(x);
      else if (b.dataset.act === 'del') remove(x.id);
      else {
        const slot = li.querySelector('.lb-slot'); slot.hidden = !slot.hidden;
        if (!slot.hidden) { slot.innerHTML = editorHTML(x); b.textContent = 'ปิด'; } else render();   // closing refreshes stats + summary
      }
    });
    const download = (name, text, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
    const stamp = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
    const iso = t => (t ? new Date((t + 7 * 3600) * 1000).toISOString().slice(0, 16).replace('T', ' ') : '');
    $('lbCsv').addEventListener('click', () => {
      const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const head = ['id', 'ที่มา', 'ตลาด', 'TF', 'ฝั่ง', 'เวลาเข้า (ไทย)', 'ราคาเข้า', 'SL', 'TP', 'เวลาออก (ไทย)', 'ราคาออก', 'ผล', 'ราคาวิ่ง ($)', 'R', 'killzone', '1H ตรง', 'ตัดสิน', 'ป้าย', 'โน้ต'];
      const rows = list.slice().sort((a, b) => a.entryT - b.entryT).map(x => {
        const o = outcome(x), r = o.r ?? x.r;
        return [x.id, x.src === 'engine' ? 'ระบบ' : 'กดเอง', x.k, x.tf, x.dir === 1 ? 'BUY' : 'SELL', iso(x.entryT), x.entry, x.sl ?? '', x.tp ?? '', iso(x.exitT), x.exit ?? '',
          RES[x.res] || '', o.move == null ? '' : o.move.toFixed(2), r == null ? '' : r.toFixed(2), x.kz || '', x.h1ok ? 'ใช่' : 'ไม่', x.decision ? DEC[x.decision] : '', x.tags.join(' / '), x.note];
      });
      download(`smc-labels-${stamp()}.csv`, '﻿' + [head, ...rows].map(r => r.map(q).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
      toast('ส่งออก CSV แล้ว เปิดด้วย Excel ได้', 'ok');
    });
    $('lbJson').addEventListener('click', () => {
      download(`smc-labels-backup-${stamp()}.json`, JSON.stringify({ app: 'smc-desk', kind: 'labels', v: 1, labels: list }, null, 1), 'application/json');
      toast('สำรอง label แล้ว เก็บไฟล์นี้ไว้เผื่อเปลี่ยนเครื่อง', 'ok');
    });
    $('lbImport').addEventListener('click', () => $('lbFile').click());
    $('lbFile').addEventListener('change', async () => {
      const f = $('lbFile').files[0]; $('lbFile').value = '';
      if (!f) return;
      try {
        const d = JSON.parse(await f.text()), inc = Array.isArray(d) ? d : d.labels;
        if (!Array.isArray(inc)) throw new Error('ไม่พบรายการ label ในไฟล์');
        const ok = inc.filter(x => x && x.id && x.k && x.entryT && x.entry != null);
        let add = 0, upd = 0;
        for (const x of ok) {
          const c = get(x.id);
          if (!c) { list.push({ decision: null, tags: [], note: '', ...x }); add++; }
          else if ((x.updated || '') > (c.updated || '')) { Object.assign(c, x); upd++; }
        }
        persist(); changed();
        toast(`นำเข้าแล้ว เพิ่ม ${add} อัปเดต ${upd} (ข้าม ${inc.length - add - upd})`, 'ok');
      } catch (e) { toast(`อ่านไฟล์ไม่ได้: ${e.message} ต้องเป็นไฟล์ .json จากปุ่มสำรอง label`, 'err'); }
    });
  }
  subs.push(render);
  bindTab();
  window.SMCLabels = { TAGS, fromSig, get, upsert, saveMany, remove, outcome, editorHTML, summary, render, onChange: f => subs.push(f), all: () => list };
}
