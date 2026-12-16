/* Billtrace image helpers (pure functions, no DOM): page detection for camera photos. */
(function (root) {
  'use strict';
  function otsu(gray) {
    var hist = new Array(256).fill(0), n = gray.length, i;
    for (i = 0; i < n; i++) hist[gray[i]]++;
    var sum = 0; for (i = 0; i < 256; i++) sum += i * hist[i];
    var sumB = 0, wB = 0, best = 0, th = 128;
    for (i = 0; i < 256; i++) {
      wB += hist[i]; if (!wB) continue;
      var wF = n - wB; if (!wF) break;
      sumB += i * hist[i];
      var mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; th = i; }
    }
    return th;
  }
  /* gray: Uint8 luminance array of w*h. Returns {x,y,w,h} as fractions of the image (0..1) around the bright page,
     or null when the photo is already (almost) just the page, or no clear page is found. */
  function findPageBox(gray, w, h) {
    if (!gray || w < 20 || h < 20) return null;
    var th = otsu(gray), rows = new Array(h).fill(0), cols = new Array(w).fill(0), x, y, bright = 0;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) if (gray[y * w + x] > th) { rows[y]++; cols[x]++; bright++; }
    var frac = bright / (w * h);
    if (frac < 0.15 || frac > 0.9) return null; // no page, or mostly page already
    function span(arr, len, need) {
      var a = 0, b = len - 1;
      while (a < len && arr[a] < need) a++;
      while (b > a && arr[b] < need) b--;
      return [a, b];
    }
    var ry = span(rows, h, w * 0.25), cx = span(cols, w, h * 0.25);
    var bw = cx[1] - cx[0] + 1, bh = ry[1] - ry[0] + 1;
    if (bw < w * 0.3 || bh < h * 0.3) return null;
    if (bw * bh > w * h * 0.93) return null; // not worth cropping
    var mx = Math.round(w * 0.015), my = Math.round(h * 0.015);
    var x0 = Math.max(0, cx[0] - mx), y0 = Math.max(0, ry[0] - my), x1 = Math.min(w - 1, cx[1] + mx), y1 = Math.min(h - 1, ry[1] + my);
    return { x: x0 / w, y: y0 / h, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h };
  }
  var api = { findPageBox: findPageBox, otsu: otsu };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BilltraceImg = api;
})(typeof window !== 'undefined' ? window : this);
