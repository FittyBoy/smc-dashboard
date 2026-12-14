/* SMC Desk — economic calendar (USD news for gold and BTC).
 * ForexFactory's feed has no CORS header, so a GitHub Action (tools/fetch_news.py, hourly) copies it into
 * data/news.json in this repo; the page reads that file. Red = USD high impact, orange = USD medium.
 * Trading pauses from 30 min before to 30 min after a red event (60 min after Fed rate decisions / the Fed chair). */
(() => {
  const SRC = ['https://raw.githubusercontent.com/FittyBoy/smc-dashboard/main/data/news.json', 'data/news.json'];
  const BEFORE = 30 * 60, AFTER = 30 * 60, AFTER_FED = 60 * 60;
  const FED = /FOMC|Federal Funds Rate|Fed Chair|Powell/i;
  // short Thai names for the events that move gold most (the English title stays visible too)
  const TH = [
    [/Non-Farm|NFP/i, 'การจ้างงาน (NFP)'], [/Unemployment Rate/i, 'อัตราว่างงาน'], [/Unemployment Claims/i, 'คนขอสวัสดิการว่างงาน'],
    [/Core CPI/i, 'เงินเฟ้อพื้นฐาน (CPI)'], [/\bCPI\b/i, 'เงินเฟ้อ (CPI)'], [/Core PCE/i, 'เงินเฟ้อ PCE พื้นฐาน'], [/\bPCE\b/i, 'เงินเฟ้อ PCE'],
    [/Core PPI/i, 'ราคาผู้ผลิตพื้นฐาน (PPI)'], [/\bPPI\b/i, 'ราคาผู้ผลิต (PPI)'], [/Federal Funds Rate/i, 'ดอกเบี้ยเฟด'],
    [/FOMC Statement|FOMC Press/i, 'แถลงการณ์เฟด'], [/FOMC.*Minutes/i, 'บันทึกประชุมเฟด'], [/Fed Chair|Powell/i, 'ประธานเฟดพูด'],
    [/Core Retail Sales/i, 'ยอดค้าปลีกพื้นฐาน'], [/Retail Sales/i, 'ยอดค้าปลีก'], [/GDP/i, 'GDP'], [/ISM Manufacturing/i, 'ISM ภาคการผลิต'],
    [/ISM Services/i, 'ISM ภาคบริการ'], [/JOLTS/i, 'ตำแหน่งงานว่าง (JOLTS)'], [/ADP/i, 'จ้างงานเอกชน (ADP)'],
    [/UoM Consumer Sentiment/i, 'ความเชื่อมั่นผู้บริโภค'], [/UoM Inflation/i, 'คาดการณ์เงินเฟ้อ'], [/Philly Fed/i, 'ดัชนีโรงงานฟิลาเดลเฟีย'],
    [/Empire State/i, 'ดัชนีโรงงานนิวยอร์ก'], [/Durable Goods/i, 'สินค้าคงทน'], [/Flash Manufacturing PMI/i, 'PMI ภาคการผลิต'],
    [/Flash Services PMI/i, 'PMI ภาคบริการ'], [/Average Hourly Earnings/i, 'ค่าแรงรายชั่วโมง'], [/Building Permits|Housing Starts/i, 'ภาคบ้าน'],
  ];
  let data = null, err = null, loading = false;
  const subs = [];
  const now = () => Date.now() / 1000;
  const thai = (e) => (TH.find(([re]) => re.test(e.title)) || [null, ''])[1];
  const label = e => thai(e) || e.title;
  const after = e => (FED.test(e.title) ? AFTER_FED : AFTER);
  const usd = () => (data ? data.events.filter(e => e.cur === 'USD') : []);
  const tradingDay = t => window.SMCDraw.tradingDay(t);   // forex day: 17:00 New York → 17:00 New York
  const hm = t => new Date(t * 1000).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });
  const day = t => new Date(t * 1000).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short' });
  function until(t) {
    const s = Math.max(0, Math.round(t - now())), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    if (s < 60) return 'ไม่ถึง 1 นาที';
    return h >= 24 ? `${Math.floor(h / 24)} วัน ${h % 24} ชม.` : h ? `${h} ชม. ${m} นาที` : `${m} นาที`;
  }

  async function load() {
    if (loading) return; loading = true;
    let lastErr = null;
    for (const u of SRC) {
      try {
        const r = await fetch(`${u}?h=${Math.floor(Date.now() / 6e5)}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        if (!d || !Array.isArray(d.events)) throw new Error('ไฟล์ข่าวรูปแบบไม่ถูก');
        data = d; lastErr = null; break;
      } catch (e) { lastErr = `${u.startsWith('http') ? 'GitHub' : 'เว็บนี้'}: ${e.message}`; }
    }
    err = lastErr; loading = false;
    render(); subs.forEach(f => { try { f(); } catch (e) { console.warn(e); } });
  }

  // red USD event whose no-trade window (30 min before .. 30/60 min after) covers now
  const block = () => usd().find(e => e.impact === 'H' && now() >= e.t - BEFORE && now() <= e.t + after(e)) || null;
  // red USD events in today's forex day
  const today = () => { const d = tradingDay(now()); return usd().filter(e => e.impact === 'H' && tradingDay(e.t) === d); };
  const next = () => usd().find(e => e.impact === 'H' && e.t + after(e) > now()) || null;
  // the data is fresh if it changed within ~8 days (the calendar changes at least once a week)
  const stale = () => !data || now() - data.updated > 8 * 86400;
  const windowText = e => `${hm(e.t - BEFORE)}–${hm(e.t + after(e))}`;

  // ---------- news card on the dashboard ----------
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function render() {
    if (!$('newsCard')) return;
    const badge = $('newsBadge'), nx = $('newsNext'), list = $('newsList'), note = $('newsNote');
    if (!data) {
      badge.className = 'badge blocked'; badge.textContent = 'ดึงไม่ได้';
      nx.textContent = err ? `ดึงปฏิทินข่าวไม่ได้ (${err}) เช็คเองที่ ForexFactory ก่อนเทรด` : 'กำลังโหลดปฏิทินข่าว…';
      list.innerHTML = err ? '' : '<li class="sk"></li><li class="sk"></li>';
      note.hidden = !err; return;
    }
    const b = block(), n = next(), td = today();
    if (b) {
      badge.className = 'badge ready'; badge.textContent = 'ใกล้ข่าว';
      nx.textContent = `${label(b)} ${hm(b.t)} งดเข้าไม้ใหม่ถึง ${hm(b.t + after(b))}`;
    } else if (td.some(e => e.t + after(e) > now())) {
      badge.className = 'badge forming'; badge.textContent = 'วันนี้มีข่าวแดง';
      const e = td.find(x => x.t + after(x) > now());
      nx.textContent = `${label(e)} ${hm(e.t)} (อีก ${until(e.t)}) งดเข้า ${windowText(e)}`;
    } else if (n) {
      badge.className = 'badge'; badge.textContent = 'ปกติ';
      nx.textContent = `ข่าวแดงถัดไป: ${label(n)} ${day(n.t)} ${hm(n.t)} (อีก ${until(n.t)})`;
    } else {
      badge.className = 'badge'; badge.textContent = 'ปกติ';
      nx.textContent = 'สัปดาห์นี้ไม่มีข่าวแดง USD เหลือแล้ว';
    }
    const up = usd().filter(e => e.t + after(e) > now()).slice(0, 8);
    list.innerHTML = up.length ? up.map(e => {
      const th = thai(e), live = now() >= e.t - BEFORE && now() <= e.t + after(e);
      return `<li class="nw ${e.impact === 'H' ? 'red' : 'org'} ${live ? 'live' : ''}"><i></i><span class="when num">${esc(day(e.t))} ${esc(hm(e.t))}</span>
        <span class="what">${esc(th || e.title)}${th ? `<small>${esc(e.title)}</small>` : ''}</span>
        <span class="fc">${e.fc ? `คาด ${esc(e.fc)}` : ''}${e.prev ? `<small>ก่อน ${esc(e.prev)}</small>` : ''}</span></li>`;
    }).join('') : '<li class="nw-empty">ไม่มีข่าว USD สำคัญเหลือในสัปดาห์นี้</li>';
    note.hidden = false;
    note.innerHTML = stale()
      ? `ข้อมูลข่าวอาจเก่า (อัปเดตล่าสุด ${esc(day(data.updated))}) เช็คเองที่ <a href="https://www.forexfactory.com/calendar" target="_blank" rel="noopener">ForexFactory</a>`
      : `จุดแดง = ข่าวแรง งดเข้า 30 นาทีก่อนและหลัง (ดอกเบี้ยเฟด 60 นาทีหลัง) · จุดส้ม = ข่าวกลาง ระวัง · เวลาไทย · จาก <a href="https://www.forexfactory.com/calendar" target="_blank" rel="noopener">ForexFactory</a>`;
  }

  // news lines for the chart: logical index of each USD event on these candles (future events go past the last candle)
  function marks(bars, tf) {
    if (!data || !bars || !bars.length) return [];
    const sec = tf === '15m' ? 900 : 300, last = bars[bars.length - 1], first = bars[0].t;
    return usd().filter(e => e.t >= first && e.t <= last.t + 40 * sec).map(e => {
      let i;
      if (e.t > last.t) i = bars.length - 1 + (e.t - last.t) / sec;
      else { i = window.SMCDraw.idxOf(bars, e.t); if (bars[i].t > e.t) i -= (bars[i].t - e.t) / sec; }
      return { i, red: e.impact === 'H', text: thai(e) || e.title };
    });
  }

  window.SMCNews = { load, block, today, next, stale, label, hm, until, windowText, marks, onChange: f => subs.push(f), get error() { return err; }, get loaded() { return !!data; } };
  load();
  setInterval(load, 30 * 60e3);
  setInterval(render, 30e3);   // countdown
})();
