/* Scout payslip: layout-aware field extraction from word boxes (OCR words or PDF text items).
   Pure functions, no DOM. words: [{t, x0, y0, x1, y1}] in a single coordinate space (y grows downward). */
(function (root) {
  'use strict';
  var NUM_RE = /^\(?-?\d{1,3}(?:,\d{3})*(?:\.\d+)?%?\)?$|^\(?-?\d+(?:\.\d+)?%?\)?$/;
  function norm(s) { return String(s || '').replace(/[‎‏‪-‮"'`´׳״”“‘’.,:;()\[\]|]/g, '').replace(/\s+/g, ' ').trim(); }
  function parseNum(t) {
    var s = String(t).replace(/[()|\u200e\u200f]/g, '').replace(/%$/, '').replace(/,/g, '');
    var v = parseFloat(s); return isNaN(v) ? null : v;
  }
  function isNum(t) { return NUM_RE.test(String(t).replace(/[‎‏]/g, '')); }

  var AMOUNT = {
    gross: ['סהכ ברוטו', 'סך ברוטו', 'שכר ברוטו', 'סהכ תשלומים', 'סך תשלומים', 'סהכ זכויות', 'ברוטו', 'gross'],
    base: ['שכר בסיס', 'שכר יסוד', 'שכר בסיסי', 'שכר חודשי', 'משכורת', 'בסיס', 'base salary', 'basic'],
    ot: ['שעות נוספות', 'שעות נוסף', 'שנ', 'שינ', 'נוספות', 'עבודה בשבת', '#otpct'],
    bonus: ['פרמיה', 'בונוס', 'עמלות', 'תמריץ', 'מענק'],
    travel: ['דמי נסיעה', 'דמי נסיעות', 'הוצאות נסיעה', 'נסיעות', 'נסיעה'],
    tax: ['מס הכנסה', 'ניכוי מס', 'מהכ', 'income tax'],
    ni: ['ביטוח לאומי', 'בטוח לאומי', 'בלל', 'national insurance'],
    health: ['דמי בריאות', 'ביטוח בריאות', 'מס בריאות', 'בריאות'],
    dedTotal: ['סהכ ניכויים', 'סך ניכויים', 'סהכ ניכוי', 'סך הניכויים'],
    net: ['שכר נטו', 'סהכ נטו'],
    hours: ['שעות עבודה', 'שעות חודשיות', 'שעות לתשלום', 'סהכ שעות', 'כמות שעות', 'שעות חודש'],
    rate: ['תעריף שעתי', 'שכר שעתי', 'תעריף לשעה', 'שכר לשעה']
  };
  var HDR = { 'סכום': 'amt', 'הסכום': 'amt', 'amount': 'amt', 'כמות': 'qty', 'יחידות': 'qty', 'qty': 'qty', 'quantity': 'qty', 'תעריף': 'rate', 'מחיר': 'rate', 'rate': 'rate', 'price': 'rate', 'אחוז': 'qty', 'יתרה': 'qty', 'ימים': 'qty' };
  var WANT_HDR = { hours: 'qty', rate: 'rate' };
  var PCT = {
    pensionEmpPct: ['פנסיה עובד', 'הפרשת עובד לפנסיה', 'עובד פנסיה', 'תגמולי עובד', 'פנסיה ניכוי עובד'],
    pensionEmrPct: ['פנסיה מעסיק', 'הפרשת מעסיק לפנסיה', 'מעסיק פנסיה', 'תגמולי מעסיק', 'פנסיה מעביד'],
    pensionSevPct: ['פיצויים', 'פיצוי'],
    studEmpPct: ['קרן השתלמות עובד', 'השתלמות עובד'],
    studEmrPct: ['קרן השתלמות מעסיק', 'השתלמות מעסיק', 'השתלמות מעביד']
  };
  var STOP_AFTER = ['מצטבר', 'מצטברים', 'שנתי', 'מתחילת'];

  // photos are never level: find the rotation that makes text rows sharpest, then rotate word centres back
  function deskew(words) {
    var ws = words.filter(function (w) { return w && String(w.t).trim() && w.x1 > w.x0 && w.y1 > w.y0; });
    if (ws.length < 8) return ws;
    var hs = ws.map(function (w) { return w.y1 - w.y0; }).sort(function (a, b) { return a - b; });
    var bin = Math.max(3, hs[Math.floor(hs.length / 2)] * 0.5), best = 0, bestScore = -1, a;
    for (a = -5; a <= 5.001; a += 0.25) {
      var r = a * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r), hist = {}, sc = 0;
      ws.forEach(function (w) {
        var y = ((w.y0 + w.y1) / 2) * c - ((w.x0 + w.x1) / 2) * sn, k = Math.round(y / bin);
        hist[k] = (hist[k] || 0) + 1;
      });
      for (var k in hist) sc += hist[k] * hist[k];
      if (sc > bestScore + 1e-9) { bestScore = sc; best = a; }
    }
    if (Math.abs(best) < 0.2) return ws;
    var rr = best * Math.PI / 180, cc = Math.cos(rr), ss = Math.sin(rr);
    return ws.map(function (w) {
      var xc = (w.x0 + w.x1) / 2, yc = (w.y0 + w.y1) / 2;
      var nx = xc * cc + yc * ss, ny = yc * cc - xc * ss, dx = nx - xc, dy = ny - yc;
      return { t: w.t, x0: w.x0 + dx, x1: w.x1 + dx, y0: w.y0 + dy, y1: w.y1 + dy };
    });
  }

  function clusterRows(words) {
    var ws = deskew(words);
    if (!ws.length) return [];
    var hs = ws.map(function (w) { return w.y1 - w.y0; }).sort(function (a, b) { return a - b; });
    var med = hs[Math.floor(hs.length / 2)];
    ws.forEach(function (w) { w.yc = (w.y0 + w.y1) / 2; });
    ws.sort(function (a, b) { return a.yc - b.yc; });
    var rows = [];
    ws.forEach(function (w) {
      var r = rows[rows.length - 1];
      if (r && Math.abs(w.yc - r.yc) <= med * 0.55) { r.w.push(w); r.yc = (r.yc * (r.w.length - 1) + w.yc) / r.w.length; }
      else rows.push({ yc: w.yc, w: [w] });
    });
    return rows;
  }

  // find label matches in a row: words in RTL reading order (right to left); returns [{x0,x1,i0,i1,stop}]
  function lev(a, b) {
    var m = a.length, n = b.length, i, j, prev = [], cur;
    for (j = 0; j <= n; j++) prev[j] = j;
    for (i = 1; i <= m; i++) {
      cur = [i];
      for (j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  // OCR merges words ("שכריסוד") and garbles letters ("בונום"): match on the joined letters, allow 1 typo in longer labels
  function findLabels(row, pats) {
    var ws = row.w.slice().sort(function (a, b) { return b.x0 - a.x0; });
    var toks = ws.map(function (w) { return norm(w.t).toLowerCase().replace(/\s+/g, ''); });
    var isN = ws.map(function (w) { return isNum(w.t); });
    var out = [];
    for (var p = 0; p < pats.length; p++) {
      var pj = pats[p].replace(/ /g, '');
      if (pj === '#otpct') {
        // overtime premium markers (125%, 150%...) stand in for a label OCR could not read ("ש"נ")
        ws.forEach(function (w, i) { if (/^\(?1[2-9]\d(?:\.\d+)?%\)?$/.test(String(w.t).replace(/[\u200e\u200f]/g, ''))) out.push({ pi: p, x0: w.x0, x1: w.x1, span: [w], stop: false }); });
        continue;
      }
      for (var i = 0; i < ws.length; i++) {
        for (var L = 1; L <= 4 && i + L <= ws.length; L++) {
          if (isN[i + L - 1]) break;
          var joined = toks.slice(i, i + L).join('');
          if (joined.length > pj.length + 2) break;
          var hit = joined === pj || (pj.length >= 5 && joined.length >= 4 && lev(joined, pj) <= (pj.length >= 9 ? 2 : 1));
          if (!hit) continue;
          var span = ws.slice(i, i + L);
          var nxt = ws[i + L], stop = !!(nxt && STOP_AFTER.indexOf(norm(nxt.t)) > -1);
          out.push({ pi: p, x0: Math.min.apply(null, span.map(function (q) { return q.x0; })), x1: Math.max.apply(null, span.map(function (q) { return q.x1; })), span: span, stop: stop });
          break;
        }
      }
    }
    return out;
  }

  function hasHeb(s) { return /[\u0590-\u05ff]|^#/.test(s); }
  // numbers eligible for a label: on the preferred side first (Hebrew label: number to its left; Latin: to its right),
  // never crossing another label of the same row; decimals preferred over bare integers (quantities, counters)
  function pickNumber(row, lab, wantPct, others, heb, hdrs, wantType, anyNum) {
    var nums = [];
    row.w.forEach(function (w) {
      if (lab.span.indexOf(w) > -1) return;
      var t = String(w.t).replace(/[|\u200e\u200f]/g, '');
      if (!isNum(t)) return;
      var v = parseNum(t); if (v == null) return;
      var nn = { v: v, pct: /%/.test(t), dec: /\.\d/.test(t), x0: w.x0, x1: w.x1 };
      nn.type = w._type || null;
      nums.push(nn);
    });
    var firstDir = heb ? -1 : 1, prod = null;
    function side(dir) { // dir -1 = left of label, +1 = right
      prod = null;
      var list = nums.filter(function (n) {
        if (dir < 0 ? n.x1 > lab.x0 + 4 : n.x0 < lab.x1 - 4) return false;
        // fallback side: a number already owned by another label (that label sits beyond it) is not ours
        if (dir !== firstDir && others.some(function (o) {
          if (o === lab || (o.x0 === lab.x0 && o.x1 === lab.x1)) return false;
          return firstDir < 0 ? o.x0 >= n.x1 - 4 : o.x1 <= n.x0 + 4;
        })) return false;
        // blocked by another label between?
        return !others.some(function (o) {
          if (o === lab || (o.x0 === lab.x0 && o.x1 === lab.x1)) return false;
          return dir < 0 ? (o.x1 <= lab.x0 + 4 && o.x0 >= n.x1 - 4) : (o.x0 >= lab.x1 - 4 && o.x1 <= n.x0 + 4);
        });
      });
      if (wantPct) {
        var pc = list.filter(function (n) { return n.pct; });
        list = pc.length ? pc : list.filter(function (n) { return n.dec && n.v > 0 && n.v <= 30; });
      } else {
        list = list.filter(function (n) { return !n.pct; });
        if (wantType) {
          var wt = list.filter(function (n) { return n.type === wantType; });
          if (wt.length) list = wt;
        } else {
          // money fields: take the amount column; never quantity / rate columns when an amount is present
          var am = list.filter(function (n) { return n.type === 'amt'; });
          if (am.length) list = am;
          else {
            var hasQ = list.some(function (n) { return n.type === 'qty'; }), hasR = list.some(function (n) { return n.type === 'rate'; });
            var un = list.filter(function (n) { return !n.type && n.dec; }).sort(function (a, b) { return dir < 0 ? b.x1 - a.x1 : a.x0 - b.x0; });
            // a quantity/rate table whose other header was not read: the unlabeled column is the missing one
            if (hasR && !hasQ && un.length) un[0].type = 'qty';
            else if (hasQ && !hasR && un.length) un[0].type = 'rate';
          }
          if (am.length) { /* amount column present */ }
          else if (list.some(function (n) { return n.type === 'qty'; }) && list.some(function (n) { return n.type === 'rate'; })) {
            // quantity x rate table with no amount column (e.g. hours x hourly rate): the amount is their product
            var ord = list.slice().sort(function (a, b) { return dir < 0 ? b.x1 - a.x1 : a.x0 - b.x0; });
            var q = ord.filter(function (n) { return n.type === 'qty'; })[0], r = ord.filter(function (n) { return n.type === 'rate'; })[0];
            prod = { v: Math.round(q.v * r.v * 100) / 100, qty: q.v, rate: r.v };
            list = [q, r];
          } else {
            var nq = list.filter(function (n) { return n.type !== 'qty' && n.type !== 'rate'; });
            if (nq.length) list = nq;
          }
        }
        if (!anyNum) { var dec = list.filter(function (n) { return n.dec; }); if (dec.length) list = dec; }
        // no column headers read and several different amounts beside the label: only trust an a x b = c relation
        if (!wantType && list.length >= 2 && !list.some(function (n) { return n.type; })) {
          var vals = list.map(function (n) { return n.v; }), distinct = vals.filter(function (v, i) { return vals.indexOf(v) === i; });
          if (distinct.length >= 2) {
            var hit = null;
            distinct.forEach(function (c) { distinct.forEach(function (a1) { distinct.forEach(function (b1) {
              if (a1 !== c && b1 !== c && a1 <= b1 && Math.abs(a1 * b1 - c) <= Math.max(0.02, c * 0.005)) hit = c;
            }); }); });
            if (hit == null) return null;
            return { v: hit };
          }
        }
      }
      list.sort(function (a, b) { return dir < 0 ? b.x1 - a.x1 : a.x0 - b.x0; });
      if (!list.length) return null;
      if (prod) return prod;
      return { v: list[0].v, weak: list[0].type === 'rate' };
    }
    var first = heb ? -1 : 1, v = side(first);
    return v != null ? v : side(-first);
  }

  // table column headers (סכום / כמות / תעריף ...): a number is classified by the header nearest above it
  function collectHeaders(rows) {
    var hs = [];
    rows.forEach(function (r) {
      r.w.forEach(function (w) {
        var t = norm(w.t).toLowerCase();
        if (HDR[t]) hs.push({ type: HDR[t], xc: (w.x0 + w.x1) / 2, y: r.yc, wd: w.x1 - w.x0 });
      });
    });
    return hs;
  }
  function numType(n, y, hdrs) {
    var xc = (n.x0 + n.x1) / 2, best = null;
    hdrs.forEach(function (h) {
      if (h.y >= y - 1) return;
      var dx = Math.abs(h.xc - xc);
      if (dx > Math.max(h.wd, n.x1 - n.x0) * 1.6 + 25) return;
      var sc = dx + (y - h.y) * 0.02;
      if (!best || sc < best.sc) best = { sc: sc, type: h.type };
    });
    return best ? best.type : null;
  }

  function allLabels(row) {
    var out = [];
    [AMOUNT, PCT].forEach(function (g) {
      Object.keys(g).forEach(function (k) {
        findLabels(row, g[k]).forEach(function (l) { out.push(l); });
      });
    });
    return out;
  }

  function extractGeo(words) {
    var rows = clusterRows(words), res = {};
    rows.forEach(function (r) { r.others = allLabels(r); });
    var hdrs = collectHeaders(rows);
    // classify every number by the header above it; numbers without a header inherit the type of their column
    var allNums = [];
    rows.forEach(function (r) {
      r.w.forEach(function (w) {
        if (!isNum(w.t)) return;
        w._n = { xc: (w.x0 + w.x1) / 2, wd: w.x1 - w.x0, y: r.yc };
        w._type = numType({ x0: w.x0, x1: w.x1 }, r.yc, hdrs);
        allNums.push(w);
      });
    });
    allNums.forEach(function (w) {
      if (w._type) return;
      var best = null;
      allNums.forEach(function (o) {
        if (!o._type || o === w) return;
        var dx = Math.abs(o._n.xc - w._n.xc);
        if (dx <= Math.max(o._n.wd, w._n.wd) * 0.6 && (!best || dx < best.dx)) best = { dx: dx, t: o._type };
      });
      if (best) w._type = best.t;
    });
    function run(group, wantPct) {
      Object.keys(group).forEach(function (k) {
        var best = null;
        rows.forEach(function (row) {
          findLabels(row, group[k]).forEach(function (lab) {
            if (lab.stop) return;
            var pk = pickNumber(row, lab, wantPct, row.others, hasHeb(group[k][lab.pi]), hdrs, WANT_HDR[k] || null, k === 'hours');
            if (pk == null || pk.v <= 0) return;
            if (!best || lab.pi < best.pi || (lab.pi === best.pi && row.yc < best.y)) best = { v: pk.v, pi: lab.pi, y: row.yc, qty: pk.qty, rate: pk.rate, weak: !!pk.weak };
          });
        });
        if (best) { res[k] = best.v; if (best.weak) (res._weak = res._weak || {})[k] = true; if (best.qty != null) (res._prod = res._prod || {})[k] = true; if (k === 'base' && best.qty != null) { res._bq = best.qty; res._br = best.rate; if (res.hours == null) res.hours = best.qty; if (res.rate == null) res.rate = best.rate; } }
      });
    }
    run(AMOUNT, false); run(PCT, true);
    return res;
  }

  var api = { extractGeo: extractGeo, clusterRows: clusterRows, _norm: norm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PayslipGeo = api;
})(typeof window !== 'undefined' ? window : this);
