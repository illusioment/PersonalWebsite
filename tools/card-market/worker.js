/* Runs the card matcher off the main thread so the camera view stays smooth. */
importScripts("match.js");
let ready = null, M = null;
const DATA = "../../data/scan/";
async function load() {
  const meta = await (async () => { const r = await fetch(DATA + "cards.json"); if (!r.ok) throw new Error("cards " + r.status); return r.json(); })();
  const r = await fetch(DATA + "vectors.bin?v=" + encodeURIComponent(meta.updated));
  if (!r.ok) throw new Error("vectors " + r.status);
  const v = new Int8Array(await r.arrayBuffer());
  if (meta.dims !== CardMatch.DIMS || v.length !== meta.cards.length * meta.dims) throw new Error("scanner data doesn't match the scanner");
  M = new CardMatch.Matcher(v, meta.stats);
  return { cards: meta.cards, sets: meta.sets, listed: meta.listed };
}
onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "load") { ready = ready || load(); postMessage({ type: "ready", ...(await ready) }); return; }
    await ready;
    let best = null;
    for (const f of m.frames) {
      const p = CardMatch.prepare({ w: f.w, h: f.h, ch: 4, data: new Uint8ClampedArray(f.buf) });
      const r = M.identify(p, [{ cx: f.w / 2, cy: f.h / 2, w: f.guide }], { k: 12 });
      if (!best || r.hits[0][1] > best.hits[0][1]) best = r;
    }
    const D = CardMatch.DIMS, a = best.hits[0][0];
    const hits = best.hits.map(([i, s]) => {   // "twin" = same artwork as the best hit, such as a reprint
      let t = 0; for (let d = 0; d < D; d++) t += M.v[a * D + d] * M.v[i * D + d];
      return { i, s, twin: t * M.fn[a] * M.fn[i] > .9 };
    });
    const rival = hits.find((h) => !h.twin);
    postMessage({ type: "result", id: m.id, hits, score: hits[0].s, lead: hits[0].s - (rival ? rival.s : 0) });
  } catch (err) {
    if (m.type === "load") ready = null;
    postMessage({ type: "error", id: m.id, during: m.type, message: String(err && err.message || err) });
  }
};
