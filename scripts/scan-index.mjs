/* Builds the card scanner's fingerprints. Runs on GitHub's servers
   (see .github/workflows/scan-index.yml), not in the browser. It writes:
     data/scan/cards.json   every scannable card, in the same order as the fingerprints
     data/scan/vectors.bin  one short fingerprint per card
     data/scan/report.json  how well the scanner does on simulated phone photos
   Later runs only download cards that are new. Set REBUILD=1 to start over. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import "../tools/card-market/match.js";
import { evaluate } from "./scan-test.mjs";

const { DIMS, prepare, describe, whiten, Matcher } = globalThis.CardMatch;
const API = "https://api.tcgdex.net/v2/en", DIR = "data/scan/";
const SKIP_SERIES = ["tcgp"];   // digital-only cards
const MIN_NEW = process.env.REBUILD || process.env.FORCE ? 1 : 10; // wait for a few new cards before saving again
const VERSION = 1;              // raise this when match.js changes how fingerprints work
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, binary) {
  for (let a = 1; ; a++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": "PersonalWebsite card scanner index" }, signal: AbortSignal.timeout(30000) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error("HTTP " + r.status);
      return binary ? Buffer.from(await r.arrayBuffer()) : await r.json();
    } catch (e) { if (a >= 4) { console.warn("gave up on", url, e.message); return null; } await sleep(700 * a); }
  }
}
async function pool(items, size, fn) {
  let next = 0, done = 0; const out = new Array(items.length);
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); if (++done % 2000 === 0) console.log(done, "of", items.length); }
  }));
  return out;
}

const [all, sets, ...skip] = await Promise.all([get(API + "/cards"), get(API + "/sets"), ...SKIP_SERIES.map((s) => get(API + "/series/" + s))]);
if (!all?.length || !sets?.length || skip.some((s) => !s)) { console.error("The card list couldn't be read. Nothing written."); process.exit(1); }
const banned = new Set(skip.flatMap((s) => s.sets.map((x) => x.id))), setById = new Map(sets.map((s) => [s.id, s]));
const setOf = (c) => c.id.slice(0, c.id.length - c.localId.length - 1);
const live = all.filter((c) => !banned.has(setOf(c)) && setById.has(setOf(c)));
const wanted = live.filter((c) => c.image);
console.log("cards:", live.length, "with a picture:", wanted.length);

let old = null, oldVec = null;
if (!process.env.REBUILD) try {
  old = JSON.parse(await readFile(DIR + "cards.json", "utf8"));
  oldVec = new Int8Array(await readFile(DIR + "vectors.bin"));
  if (old.version !== VERSION || old.dims !== DIMS || oldVec.length !== old.cards.length * DIMS) old = null;
} catch { old = null; }
const have = new Set(old ? old.cards.map((c) => c[0]) : []);
const fresh = wanted.filter((c) => !have.has(c.id));
console.log("new:", fresh.length);
if (fresh.length < MIN_NEW) { console.log("Not enough new cards to save."); process.exit(0); }

const decode = async (c) => {
  const buf = await get(c.image + "/low.webp", true);
  if (!buf) return null;
  try {
    const { data, info } = await sharp(buf).flatten({ background: "#888" }).resize(126, 176, { fit: "fill" }).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
    return { w: info.width, h: info.height, ch: info.channels, data };
  } catch { return null; }
};
const FULL = [0, 0, 126, 0, 126, 176, 0, 176];
const raws = await pool(fresh, 24, async (c) => { const im = await decode(c); return im && describe(prepare(im), FULL, new Float32Array(DIMS)); });
const got = fresh.map((c, i) => [c, raws[i]]).filter((x) => x[1]);
console.log("fingerprinted:", got.length);

let stats = old?.stats;
if (!stats) {
  const mean = new Array(DIMS).fill(0), sd = new Array(DIMS).fill(0);
  for (const [, r] of got) for (let d = 0; d < DIMS; d++) mean[d] += r[d] / got.length;
  for (const [, r] of got) for (let d = 0; d < DIMS; d++) sd[d] += (r[d] - mean[d]) ** 2 / got.length;
  stats = { mean: mean.map((x) => +x.toFixed(5)), gain: sd.map((x) => +(Math.sqrt(x) ** -.75).toFixed(4)) };
}
const cards = old ? old.cards : [], vec = new Int8Array((cards.length + got.length) * DIMS);
if (old) vec.set(oldVec);
for (const [c, r] of got) {
  const w = whiten(r, stats); let m = 0; for (const x of w) m = Math.max(m, Math.abs(x));
  for (let d = 0; d < DIMS; d++) vec[cards.length * DIMS + d] = Math.round(w[d] / m * 127);
  cards.push([c.id, c.name, c.localId, setOf(c), c.image.replace("https://assets.tcgdex.net/en/", "")]);
}
const setInfo = {};
for (const c of cards) { const s = setById.get(c[3]); if (s) setInfo[c[3]] = [s.name, s.cardCount?.official || null]; else if (old?.sets[c[3]]) setInfo[c[3]] = old.sets[c[3]]; }
await mkdir(DIR, { recursive: true });
await writeFile(DIR + "vectors.bin", vec);
await writeFile(DIR + "cards.json", JSON.stringify({ version: VERSION, dims: DIMS, updated: new Date().toISOString(), listed: live.length, stats, sets: setInfo, cards }));
console.log("Wrote", cards.length, "fingerprints");

const report = await evaluate(new Matcher(vec, stats), cards, (c) => decode({ image: "https://assets.tcgdex.net/en/" + c[4] }), Number(process.env.TESTS || 400));
await writeFile(DIR + "report.json", JSON.stringify(report, null, 1));
console.log(JSON.stringify({ ...report, misses: undefined }, null, 1));
