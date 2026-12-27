/* Card matcher. Shared by the scanner (in a web worker) and by scripts/scan-index.mjs (in Node),
   so a card is always fingerprinted the same way on both sides.

   A fingerprint is a short list of numbers describing the card's picture: the broad pattern of
   light and dark plus the broad pattern of color. To identify a photo, we try many slightly
   different outlines around the guide frame, fingerprint each one, and keep the outline and
   card that agree best. Everything runs on the device; no photo is ever uploaded. */
(function (root) {
  "use strict";
  const GW = 32, GH = 44;                 // sampling grid laid over the card
  const LU = 10, LV = 14, CU = 5, CV = 6; // how much detail to keep: light, then color
  const COARSE = 56;                      // numbers used for the fast first pass

  const basis = (n, k) => {
    const b = new Float32Array(n * k);
    for (let u = 0; u < k; u++) for (let x = 0; x < n; x++) b[u * n + x] = Math.cos(Math.PI * (x + .5) * u / n);
    return b;
  };
  const BX = basis(GW, LU), BY = basis(GH, LV);
  const TERMS = [];
  for (let v = 0; v < LV; v++) for (let u = 0; u < LU; u++) if ((u || v) && u / LU + v / LV < 1.25) TERMS.push([0, u, v, Math.hypot(u, v * .72)]);
  for (let ch = 1; ch < 3; ch++) for (let v = 0; v < CV; v++) for (let u = 0; u < CU; u++) if (u || v) TERMS.push([ch, u, v, Math.hypot(u, v * .72) * 1.25]);
  TERMS.sort((a, b) => a[3] - b[3]);
  const DIMS = TERMS.length;

  /* Blur slightly and split into light + two color channels. img: {w, h, data, ch} */
  function prepare(img) {
    const { w, h, data } = img, ch = img.ch || 4, n = w * h, R = 1;
    const planes = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    for (let i = 0, j = 0; i < n; i++, j += ch) {
      const r = data[j], g = data[j + 1], b = data[j + 2];
      planes[0][i] = .299 * r + .587 * g + .114 * b;
      planes[1][i] = r - g;
      planes[2][i] = (r + g) / 2 - b;
    }
    const tmp = new Float32Array(n), k = 1 / (2 * R + 1);
    for (const p of planes) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let s = 0; for (let d = -R; d <= R; d++) s += p[y * w + Math.min(w - 1, Math.max(0, x + d))];
        tmp[y * w + x] = s * k;
      }
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let s = 0; for (let d = -R; d <= R; d++) s += tmp[Math.min(h - 1, Math.max(0, y + d)) * w + x];
        p[y * w + x] = s * k;
      }
    }
    return { w, h, planes };
  }

  /* Raw fingerprint of the region inside quad [x0,y0, x1,y1, x2,y2, x3,y3] (clockwise from top left). */
  const grid = [0, 1, 2].map(() => new Float32Array(GW * GH));
  const mid = new Float32Array(GH * LU), coef = [0, 1, 2].map(() => new Float32Array(LU * LV));
  function describe(p, q, out) {
    const { w, h, planes } = p;
    const dx1 = q[2] - q[4], dx2 = q[6] - q[4], sx = q[0] - q[2] + q[4] - q[6];
    const dy1 = q[3] - q[5], dy2 = q[7] - q[5], sy = q[1] - q[3] + q[5] - q[7];
    const den = dx1 * dy2 - dx2 * dy1 || 1e-9;
    const g = (sx * dy2 - dx2 * sy) / den, k = (dx1 * sy - sx * dy1) / den;
    const a = q[2] - q[0] + g * q[2], b = q[6] - q[0] + k * q[6], d = q[3] - q[1] + g * q[3], e = q[7] - q[1] + k * q[7];
    const P0 = planes[0], P1 = planes[1], P2 = planes[2], xm = w - 1.001, ym = h - 1.001;
    for (let j = 0, i = 0; j < GH; j++) {
      const v = (j + .5) / GH;
      for (let c = 0; c < GW; c++, i++) {
        const u = (c + .5) / GW, z = 1 / (g * u + k * v + 1);
        let x = (a * u + b * v + q[0]) * z - .5, y = (d * u + e * v + q[1]) * z - .5;
        x = x < 0 ? 0 : x > xm ? xm : x; y = y < 0 ? 0 : y > ym ? ym : y;
        const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, o = yi * w + xi;
        const w00 = (1 - fx) * (1 - fy), w01 = fx * (1 - fy), w10 = (1 - fx) * fy, w11 = fx * fy;
        grid[0][i] = P0[o] * w00 + P0[o + 1] * w01 + P0[o + w] * w10 + P0[o + w + 1] * w11;
        grid[1][i] = P1[o] * w00 + P1[o + 1] * w01 + P1[o + w] * w10 + P1[o + w + 1] * w11;
        grid[2][i] = P2[o] * w00 + P2[o + 1] * w01 + P2[o + w] * w10 + P2[o + w + 1] * w11;
      }
    }
    for (let c = 0; c < 3; c++) {
      const U = c ? CU : LU, V = c ? CV : LV, G = grid[c], C = coef[c];
      for (let j = 0; j < GH; j++) for (let u = 0; u < U; u++) {
        let s = 0; const o = j * GW, bo = u * GW;
        for (let x = 0; x < GW; x++) s += G[o + x] * BX[bo + x];
        mid[j * LU + u] = s;
      }
      for (let v = 0; v < V; v++) for (let u = 0; u < U; u++) {
        let s = 0; const bo = v * GH;
        for (let j = 0; j < GH; j++) s += mid[j * LU + u] * BY[bo + j];
        C[v * LU + u] = s / (GW * GH);
      }
    }
    let nl = 0, nc = 0;
    for (let i = 0; i < DIMS; i++) { const t = TERMS[i], x = coef[t[0]][t[2] * LU + t[1]]; out[i] = x; if (t[0]) nc += x * x; else nl += x * x; }
    nl = Math.sqrt(nl) + 1; nc = Math.sqrt(nc) + .25 * nl;   // ignore overall brightness, contrast and color strength
    for (let i = 0; i < DIMS; i++) out[i] /= TERMS[i][0] ? nc : nl;
    return out;
  }

  /* Emphasize what makes a card different from the average card. */
  function whiten(raw, stats) {
    let n = 0;
    for (let i = 0; i < DIMS; i++) { raw[i] = (raw[i] - stats.mean[i]) * stats.gain[i]; n += raw[i] * raw[i]; }
    n = 1 / (Math.sqrt(n) || 1);
    for (let i = 0; i < DIMS; i++) raw[i] *= n;
    return raw;
  }

  class Matcher {
    /* vectors: Int8Array, DIMS numbers per card */
    constructor(vectors, stats) {
      this.v = vectors; this.stats = stats; this.n = vectors.length / DIMS;
      this.coarse = new Int8Array(this.n * COARSE);
      this.cn = new Float32Array(this.n); this.fn = new Float32Array(this.n);
      for (let i = 0; i < this.n; i++) {
        let c = 0, f = 0;
        for (let d = 0; d < DIMS; d++) { const x = vectors[i * DIMS + d]; f += x * x; if (d < COARSE) { c += x * x; this.coarse[i * COARSE + d] = x; } }
        this.cn[i] = 1 / (Math.sqrt(c) || 1); this.fn[i] = 1 / (Math.sqrt(f) || 1);
      }
      this.q = new Float32Array(DIMS); this.s = new Float32Array(this.n);
    }
    query(p, quad) { return whiten(describe(p, quad, this.q), this.stats); }
    /* Best K cards for the current query. */
    top(K, coarse, skip) {
      const D = coarse ? COARSE : DIMS, V = coarse ? this.coarse : this.v, N = coarse ? this.cn : this.fn, q = this.q;
      let qn = 0; for (let d = 0; d < D; d++) qn += q[d] * q[d]; qn = 1 / (Math.sqrt(qn) || 1);
      const best = []; let floor = -2;
      for (let i = 0, o = 0; i < this.n; i++, o += D) {
        let s = 0; for (let d = 0; d < D; d += 1) s += q[d] * V[o + d];
        s *= N[i] * qn;
        if (s > floor && !(skip && skip.has(i))) {
          let k = best.length; while (k && best[k - 1][1] < s) k--;
          best.splice(k, 0, [i, s]); if (best.length > K) best.pop();
          if (best.length === K) floor = best[K - 1][1];
        }
      }
      return best;
    }
    bestOf(ids) {
      const q = this.q, V = this.v; let bs = -2, bi = -1;
      for (const i of ids) { let s = 0; const o = i * DIMS; for (let d = 0; d < DIMS; d++) s += q[d] * V[o + d]; s *= this.fn[i]; if (s > bs) { bs = s; bi = i; } }
      return [bi, bs];
    }
    /* Identify the card near the given outlines. guides: [{cx, cy, w, ratio}] in pixels of p; ratio is card height / width. */
    identify(p, guides, opts) {
      opts = opts || {};
      const starts = [];
      for (const g of guides) for (const sc of [.86, .93, 1, 1.07, 1.14]) for (const dx of [-.055, 0, .055]) for (const dy of [-.045, 0, .045]) for (const r of [-.06, 0, .06]) {
        const w = g.w * sc, h = w * (g.ratio || 88 / 63), cx = g.cx + dx * g.w, cy = g.cy + dy * g.w * 1.4, c = Math.cos(r), s = Math.sin(r), q = [];
        for (const [x, y] of [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]) q.push(cx + x * c - y * s, cy + x * s + y * c);
        this.query(p, q);
        const t = this.top(12, true, opts.skip);
        starts.push({ q, s: t[0][1], ids: t.map((e) => e[0]) });
      }
      starts.sort((a, b) => b.s - a.s);
      const keep = starts.slice(0, opts.starts || 8), pool = new Set();
      starts.slice(0, 24).forEach((s) => s.ids.forEach((i) => pool.add(i)));
      let ids = [...pool], final = null;
      const climb = (start, steps, list) => {
        const q = start.q.slice(); this.query(p, q); let [, s] = this.bestOf(list);
        const size = q[2] - q[0];
        for (const st of steps) for (let pass = 0; pass < 2; pass++) {
          let moved = false;
          const attempt = (fn) => {
            for (const sign of [1, -1]) {
              const t = q.slice(); fn(t, sign * st * size); this.query(p, t);
              const r = this.bestOf(list)[1];
              if (r > s + 1e-4) { s = r; for (let i = 0; i < 8; i++) q[i] = t[i]; moved = true; return; }
            }
          };
          attempt((t, d) => { t[0] += d; t[2] += d; t[4] += d; t[6] += d; });
          attempt((t, d) => { t[1] += d; t[3] += d; t[5] += d; t[7] += d; });
          attempt((t, d) => { t[0] -= d; t[6] -= d; t[2] += d; t[4] += d; t[1] -= d * 1.4; t[3] -= d * 1.4; t[5] += d * 1.4; t[7] += d * 1.4; });
          attempt((t, d) => { t[0] += d; t[2] += d; t[4] -= d; t[6] -= d; t[3] += d * .7; t[5] += d * .7; t[1] -= d * .7; t[7] -= d * .7; });
          for (let i = 0; i < 8; i++) attempt((t, d) => { t[i] += d; });
          if (!moved) break;
        }
        return { q, s };
      };
      for (const st of keep) { const r = climb(st, [.03, .015], ids); if (!final || r.s > final.s) final = r; }
      this.query(p, final.q);
      ids = this.top(24, false, opts.skip).map((e) => e[0]);
      final = climb(final, [.015, .007], ids);
      this.query(p, final.q);
      return { quad: final.q, hits: this.top(opts.k || 8, false, opts.skip) };
    }
  }
  root.CardMatch = { DIMS, GW, GH, prepare, describe, whiten, Matcher };
})(typeof globalThis !== "undefined" ? globalThis : self);
