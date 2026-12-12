/* SMC engine — our own implementation of the Smart Money Concepts ideas
 * (swing/internal structure, BOS/CHoCH, order blocks, FVG, equal highs/lows,
 * premium/discount, liquidity sweeps) plus the trading checklist.
 * Candles: [{t, o, h, l, c}] oldest first. Works in the browser (window.SMC) and in node (require).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SMC = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function atr(c, n) {
    const out = new Array(c.length).fill(0);
    let prev = 0, sum = 0;
    for (let i = 0; i < c.length; i++) {
      const tr = i ? Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c)) : c[i].h - c[i].l;
      if (i < n) { sum += tr; prev = sum / (i + 1); } else prev = (prev * (n - 1) + tr) / n;
      out[i] = prev;
    }
    return out;
  }

  // Pivot = start of a new leg: bar j=i-len is higher (lower) than every one of the next len bars.
  function legPivots(c, len) {
    const piv = [];
    let leg = 0;
    for (let i = len; i < c.length; i++) {
      let hh = -Infinity, ll = Infinity;
      for (let k = i - len + 1; k <= i; k++) { if (c[k].h > hh) hh = c[k].h; if (c[k].l < ll) ll = c[k].l; }
      const j = i - len;
      let nl = leg;
      if (c[j].h > hh) nl = 0; else if (c[j].l < ll) nl = 1;
      if (nl !== leg) piv.push(nl === 0 ? { type: 'H', idx: j, price: c[j].h, at: i } : { type: 'L', idx: j, price: c[j].l, at: i });
      leg = nl;
    }
    return piv;
  }

  // Market structure for one pivot length. Returns trend, BOS/CHoCH events and order blocks.
  function structure(c, len, pH, pL, skip) {
    const piv = legPivots(c, len);
    const byAt = {};
    piv.forEach(p => (byAt[p.at] = byAt[p.at] || []).push(p));
    let top = null, btm = null, trend = 0;
    const events = [], obs = [];
    const trail = { top: null, topIdx: -1, btm: null, btmIdx: -1 };
    for (let i = 0; i < c.length; i++) {
      (byAt[i] || []).forEach(p => {
        if (p.type === 'H') { top = { price: p.price, idx: p.idx, crossed: false }; trail.top = p.price; trail.topIdx = p.idx; }
        else { btm = { price: p.price, idx: p.idx, crossed: false }; trail.btm = p.price; trail.btmIdx = p.idx; }
      });
      if (trail.top !== null && c[i].h > trail.top) { trail.top = c[i].h; trail.topIdx = i; }
      if (trail.btm !== null && c[i].l < trail.btm) { trail.btm = c[i].l; trail.btmIdx = i; }

      if (top && !top.crossed && c[i].c > top.price && !(skip && skip(top.price, i))) {
        events.push({ type: trend === -1 ? 'CHoCH' : 'BOS', dir: 1, level: top.price, from: top.idx, to: i });
        top.crossed = true; trend = 1;
        let j = top.idx;
        for (let k = top.idx; k < i; k++) if (pL[k] < pL[j]) j = k;
        obs.push({ dir: 1, top: Math.max(pH[j], pL[j]), bottom: Math.min(pH[j], pL[j]), idx: j, created: i, mitigated: null });
      }
      if (btm && !btm.crossed && c[i].c < btm.price && !(skip && skip(btm.price, i))) {
        events.push({ type: trend === 1 ? 'CHoCH' : 'BOS', dir: -1, level: btm.price, from: btm.idx, to: i });
        btm.crossed = true; trend = -1;
        let j = btm.idx;
        for (let k = btm.idx; k < i; k++) if (pH[k] > pH[j]) j = k;
        obs.push({ dir: -1, top: Math.max(pH[j], pL[j]), bottom: Math.min(pH[j], pL[j]), idx: j, created: i, mitigated: null });
      }
      for (const ob of obs) {
        if (ob.mitigated !== null || i <= ob.created) continue;
        if (ob.dir === 1 && c[i].l < ob.bottom) ob.mitigated = i;
        if (ob.dir === -1 && c[i].h > ob.top) ob.mitigated = i;
      }
    }
    return { trend, events, obs, pivots: piv, top, btm, trail };
  }

  function fvgs(c) {
    const out = [];
    let sum = 0;
    for (let i = 2; i < c.length; i++) {
      sum += Math.abs(c[i - 1].c - c[i - 1].o) / c[i - 1].o;
      const thr = 2 * sum / (i - 1);
      const a = c[i - 2], m = c[i - 1], b = c[i];
      const body = (m.c - m.o) / m.o; // middle candle must be a strong candle (> 2x average body)
      if (b.l > a.h && m.c > a.h && body > thr) out.push({ dir: 1, top: b.l, bottom: a.h, idx: i - 1, mitigated: null });
      if (b.h < a.l && m.c < a.l && -body > thr) out.push({ dir: -1, top: a.l, bottom: b.h, idx: i - 1, mitigated: null });
    }
    for (const f of out) {
      for (let i = f.idx + 2; i < c.length; i++) {
        if ((f.dir === 1 && c[i].l < f.bottom) || (f.dir === -1 && c[i].h > f.top)) { f.mitigated = i; break; }
      }
    }
    return out;
  }

  function equalLevels(c, a200) {
    const piv = legPivots(c, 3), out = [];
    let lastH = null, lastL = null;
    for (const p of piv) {
      const thr = 0.1 * a200[p.at];
      if (p.type === 'H') { if (lastH && Math.abs(p.price - lastH.price) < thr) out.push({ type: 'EQH', level: Math.max(p.price, lastH.price), from: lastH.idx, to: p.idx, at: p.at }); lastH = p; }
      else { if (lastL && Math.abs(p.price - lastL.price) < thr) out.push({ type: 'EQL', level: Math.min(p.price, lastL.price), from: lastL.idx, to: p.idx, at: p.at }); lastL = p; }
    }
    return out;
  }

  // Liquidity sweep: wick through a known swing/internal/equal level and close back inside.
  function sweeps(c, levels) {
    const active = [], out = [];
    const byAt = {};
    levels.forEach(l => (byAt[l.at] = byAt[l.at] || []).push(l));
    for (let i = 0; i < c.length; i++) {
      for (let k = active.length - 1; k >= 0; k--) {
        const L = active[k];
        if (L.side === 'low' && c[i].l < L.price) {
          if (c[i].c > L.price) out.push({ dir: 1, level: L.price, idx: i, src: L.src, from: L.idx });
          active.splice(k, 1);
        } else if (L.side === 'high' && c[i].h > L.price) {
          if (c[i].c < L.price) out.push({ dir: -1, level: L.price, idx: i, src: L.src, from: L.idx });
          active.splice(k, 1);
        }
      }
      (byAt[i] || []).forEach(l => { active.push(l); if (active.length > 40) active.shift(); });
    }
    return out;
  }

  function analyze(c) {
    const a200 = atr(c, 200), a14 = atr(c, 14);
    const pH = c.map((b, i) => (b.h - b.l >= 2 * a200[i] ? b.l : b.h));
    const pL = c.map((b, i) => (b.h - b.l >= 2 * a200[i] ? b.h : b.l));
    const swing = structure(c, 50, pH, pL);
    const swingLevels = new Set(swing.pivots.map(p => p.price));
    const internal = structure(c, 5, pH, pL, (lvl) => swingLevels.has(lvl));
    const eqs = equalLevels(c, a200);
    const lv = [];
    swing.pivots.forEach(p => lv.push({ side: p.type === 'H' ? 'high' : 'low', price: p.price, idx: p.idx, at: p.at, src: 'swing' }));
    internal.pivots.forEach(p => lv.push({ side: p.type === 'H' ? 'high' : 'low', price: p.price, idx: p.idx, at: p.at, src: 'internal' }));
    eqs.forEach(e => lv.push({ side: e.type === 'EQH' ? 'high' : 'low', price: e.level, idx: e.to, at: e.at, src: e.type }));
    const t = swing.trail;
    const eq = t.top !== null && t.btm !== null ? (t.top + t.btm) / 2 : null;
    return { swing, internal, fvg: fvgs(c), eqs, sweeps: sweeps(c, lv), eq, range: { top: t.top, topIdx: t.topIdx, btm: t.btm, btmIdx: t.btmIdx }, atr: a14, last: c[c.length - 1] };
  }

  // Checklist on two timeframes: htf = 15m (bias, premium/discount, target), ltf = 5m (sweep, CHoCH, OB, retest).
  function evaluate(htfC, ltfC, opts) {
    opts = opts || {};
    const H = analyze(htfC), L = analyze(ltfC);
    const dir = H.swing.trend;
    // structure uses closed candles; price checks use the live (forming) candle when given
    const lastL = opts.live || ltfC[ltfC.length - 1], lastH = opts.live || htfC[htfC.length - 1];
    const items = {};
    items.bias = { ok: dir !== 0, val: dir === 1 ? 'ขาขึ้น → หาแค่ buy' : dir === -1 ? 'ขาลง → หาแค่ sell' : 'ไม่ชัด' };
    const zone = H.eq === null ? null : lastH.c < H.eq ? 'discount' : 'premium';
    items.zone = { ok: (dir === 1 && zone === 'discount') || (dir === -1 && zone === 'premium'), val: zone === 'discount' ? 'ฝั่งถูก (Discount)' : zone === 'premium' ? 'ฝั่งแพง (Premium)' : '-' };

    const look = opts.lookbackBars || 36;
    const sw = L.sweeps.filter(s => s.dir === dir && s.idx >= ltfC.length - look).pop();
    items.sweep = { ok: !!sw, val: sw ? `กวาด ${fmt(sw.level)} (${sw.src})` : 'ยังไม่มี' };

    const ch = sw ? L.internal.events.filter(e => e.type === 'CHoCH' && e.dir === dir && e.to > sw.idx).pop() : null;
    items.choch = { ok: !!ch, val: ch ? `CHoCH ที่ ${fmt(ch.level)}` : 'ยังไม่มี' };

    let ob = null;
    if (ch) {
      ob = L.internal.obs.find(o => o.created === ch.to && o.dir === dir && o.mitigated === null) ||
        L.internal.obs.filter(o => o.dir === dir && o.created >= sw.idx && o.mitigated === null).pop() || null;
    }
    const fvgHit = ob ? L.fvg.some(f => f.dir === dir && f.mitigated === null && f.idx >= ob.idx && f.bottom <= ob.top + (ob.top - ob.bottom) && f.top >= ob.bottom - (ob.top - ob.bottom)) : false;
    items.ob = { ok: !!ob, val: ob ? `OB ${fmt(ob.bottom)}–${fmt(ob.top)}${fvgHit ? ' + FVG' : ''}` : 'ยังไม่มี', fvg: fvgHit };

    const retest = ob ? (dir === 1 ? lastL.l <= ob.top && lastL.c >= ob.bottom : lastL.h >= ob.bottom && lastL.c <= ob.top) : false;
    items.retest = { ok: retest, val: retest ? 'ราคาแตะ OB แล้ว' : ob ? 'รอราคาย้อนมาแตะ OB' : '-' };

    let plan = null;
    if (ob && sw) {
      const buf = Math.max(0.15 * L.atr[L.atr.length - 1], opts.minBuffer || 0);
      const swLow = ltfC[sw.idx].l, swHigh = ltfC[sw.idx].h;
      const entry = dir === 1 ? ob.top : ob.bottom;
      const sl = dir === 1 ? Math.min(swLow, ob.bottom) - buf : Math.max(swHigh, ob.top) + buf;
      // TP = nearest untouched 15m internal high/low (liquidity) beyond entry; fallback = swing range extreme
      const n = htfC.length;
      const liq = H.internal.pivots.filter(p => p.type === (dir === 1 ? 'H' : 'L') && p.idx > n - 300 &&
        (dir === 1 ? p.price > entry : p.price < entry) &&
        !htfC.slice(p.idx + 1).some(b => (dir === 1 ? b.h > p.price : b.l < p.price)));
      const near = liq.length ? liq.reduce((a, b) => (Math.abs(b.price - entry) < Math.abs(a.price - entry) ? b : a)).price : null;
      const far = dir === 1 ? H.range.top : H.range.btm;
      const tp = near !== null ? near : far;
      const risk = Math.abs(entry - sl), rr = tp !== null && risk > 0 ? (dir === 1 ? tp - entry : entry - tp) / risk : 0;
      plan = { dir, entry, sl, tp, tp2: far, risk, rr };
    }
    items.rr = { ok: !!plan && plan.rr >= 2, val: plan ? `1:${plan.rr.toFixed(1)}` : '-' };

    const core = ['bias', 'zone', 'sweep', 'choch', 'ob', 'retest', 'rr'];
    const ready = core.every(k => items[k].ok);
    const forming = items.bias.ok && items.sweep.ok && items.choch.ok && items.ob.ok && !ready;
    const key = ob ? `${dir}:${ltfC[ob.idx].t}` : null;
    return { H, L, dir, items, plan, ready, forming, key };
  }

  function fmt(x) { return x == null ? '-' : x >= 1000 ? x.toLocaleString('en-US', { maximumFractionDigits: 1 }) : x.toFixed(2); }

  return { atr, legPivots, structure, fvgs, equalLevels, sweeps, analyze, evaluate, fmt };
});
