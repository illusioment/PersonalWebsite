/* Grades the matcher on simulated phone photos: real card pictures, tilted, off-center, blurred,
   tinted, with glare and noise, on a busy background. */
import "../tools/card-market/match.js";
const { DIMS, prepare } = globalThis.CardMatch;
function rng(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const W = 164, H = 230, CW = 126;   // photo size, and the guide frame inside it

export function photo(card, bg, r, hard, ratio = 88 / 63) {
  const CH = CW * ratio;
  const R = (m) => (r() * 2 - 1) * m, out = new Uint8ClampedArray(W * H * 3);
  const cx = W / 2 + R(CW * .05 * hard), cy = H / 2 + R(CH * .04 * hard), sc = 1 + R(.08 * hard), rot = R(.07 * hard);
  const q = [];
  for (const [x, y] of [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]]) {
    const X = x * CW * sc, Y = y * CH * sc;
    q.push(cx + X * Math.cos(rot) - Y * Math.sin(rot) + R(CW * .025 * hard), cy + X * Math.sin(rot) + Y * Math.cos(rot) + R(CH * .02 * hard));
  }
  // inverse mapping by solving the quad's homography
  const A = [], b = [], src = [[0, 0], [1, 0], [1, 1], [0, 1]];
  for (let i = 0; i < 4; i++) { const [u, v] = src[i], x = q[i * 2], y = q[i * 2 + 1]; A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u); A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v); }
  for (let i = 0; i < 8; i++) { let p = i; for (let k = i; k < 8; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k; [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let k = 0; k < 8; k++) if (k !== i) { const f = A[k][i] / A[i][i]; for (let j = i; j < 8; j++) A[k][j] -= f * A[i][j]; b[k] -= f * b[i]; } }
  const m = b.map((x, i) => x / A[i][i]);
  const gain = [1 + R(.18 * hard), 1 + R(.08 * hard), 1 + R(.2 * hard)], bright = .8 + r() * .4, lift = r() * 30 * hard, slope = R(.35 * hard);
  const gx = r() * W, gy = r() * H, gr = 14 + r() * 22, ga = r() < .6 ? r() * 170 * hard : 0, base = [r() * 200, r() * 200, r() * 200];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const z = 1 / (m[6] * x + m[7] * y + 1), u = (m[0] * x + m[1] * y + m[2]) * z, v = (m[3] * x + m[4] * y + m[5]) * z, o = (y * W + x) * 3;
    const inside = card && u >= 0 && u < 1 && v >= 0 && v < 1, s = inside ? card : bg;
    const glare = ga * Math.exp(-((x - gx) ** 2 + (y - gy) ** 2 * .5) / (2 * gr * gr)), light = bright * (1 + slope * (x / W - .5));
    for (let c = 0; c < 3; c++) {
      let val;
      if (inside) val = s.data[(Math.min(s.h - 1, v * s.h | 0) * s.w + Math.min(s.w - 1, u * s.w | 0)) * s.ch + c];
      else val = s ? .4 * s.data[((y * 3 % s.h) * s.w + (x * 2 % s.w)) * s.ch + c] + .6 * base[c] : base[c];
      out[o + c] = val * gain[c] * light + lift + glare + (r() - .5) * 24 * hard;
    }
  }
  return { w: W, h: H, ch: 3, data: out };
}

export async function evaluate(M, cards, load, count, ratio = 88 / 63) {
  const GUIDE = [{ cx: W / 2, cy: H / 2, w: CW, ratio }];
  const r = rng(7), rep = { tests: 0, exact: 0, sameArt: 0, top4: 0, ms: 0, right: [], wrong: [], absent: [], nothing: [], misses: [] };
  const sim = (a, b) => { let s = 0; for (let d = 0; d < DIMS; d++) s += M.v[a * DIMS + d] * M.v[b * DIMS + d]; return s * M.fn[a] * M.fn[b]; };
  let prev = null;
  for (let t = 0; t < count; t++) {
    const i = r() * cards.length | 0, im = await load(cards[i]);
    if (!im) continue;
    const p = prepare(photo(im, prev, r, 1, ratio)), t0 = performance.now(), res = M.identify(p, GUIDE);
    rep.ms += performance.now() - t0; rep.tests++;
    const [a, b] = res.hits, okArt = a[0] === i || sim(a[0], i) > .9;
    if (a[0] === i) rep.exact++;
    if (okArt) rep.sameArt++;
    if (res.hits.slice(0, 4).some((h) => h[0] === i)) rep.top4++;
    const rival = res.hits.find((h) => sim(h[0], a[0]) <= .9);
    (okArt ? rep.right : rep.wrong).push([+a[1].toFixed(3), +(a[1] - (rival ? rival[1] : b[1])).toFixed(3)]);
    if (!okArt) rep.misses.push([cards[i][0], cards[i][1], cards[a[0]][1], +a[1].toFixed(3), +sim(a[0], i).toFixed(2)]);
    if (t % 5 === 0) {   // a card we don't know, and a frame with no card in it
      const skip = new Set(); for (let k = 0; k < cards.length; k++) if (sim(k, i) > .8) skip.add(k);
      const put = (list, x) => { const rv = x.hits.find((h) => sim(h[0], x.hits[0][0]) <= .9); list.push([+x.hits[0][1].toFixed(3), +(x.hits[0][1] - (rv ? rv[1] : 0)).toFixed(3)]); };
      put(rep.absent, M.identify(p, GUIDE, { skip }));
      put(rep.nothing, M.identify(prepare(photo(null, im, r, 1, ratio)), GUIDE));
    }
    prev = im;
  }
  rep.ms = Math.round(rep.ms / rep.tests);
  for (const k of ["right", "wrong", "absent", "nothing"]) rep[k] = rep[k].sort((a, b) => a[0] - b[0]);
  return rep;
}
