/* Builds the card scanner's fingerprints for one game: node scripts/scan-index.mjs pokemon|yugioh|magic
   Runs on GitHub's servers (see .github/workflows/scan-index.yml), not in the browser. It writes:
     cards.json   every scannable card, in the same order as the fingerprints
     vectors.bin  one short fingerprint per card
     report.json  how well the scanner does on simulated phone photos
   into data/scan/ for Pokémon and data/scan/<game>/ for the others.
   Later runs only download cards that are new. Set REBUILD=1 to start over. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import sharp from "sharp";
import "../tools/card-market/match.js";
import { evaluate } from "./scan-test.mjs";

const { DIMS, prepare, describe, whiten, Matcher } = globalThis.CardMatch;
const GAME = process.argv[2] || "pokemon";
const DIR = "data/scan/" + (GAME === "pokemon" ? "" : GAME + "/");
const MIN_NEW = process.env.REBUILD || process.env.FORCE ? 1 : { pokemon: 10, yugioh: 40, magic: 200 }[GAME]; // wait for some new cards before saving again, to keep the repository small
const VERSION = 1;              // raise this when match.js changes how fingerprints work
const HEADERS = { "user-agent": "PersonalWebsite card scanner index", accept: "application/json;q=0.9,*/*;q=0.8" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, binary) {
  for (let a = 1; ; a++) {
    try {
      const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(60000) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error("HTTP " + r.status);
      return binary ? Buffer.from(await r.arrayBuffer()) : await r.json();
    } catch (e) { if (a >= 4) { console.warn("gave up on", url, e.message); return null; } await sleep(700 * a); }
  }
}
async function pool(items, size, fn) {
  let next = 0, done = 0; const out = new Array(items.length);
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); if (++done % 5000 === 0) console.log(done, "of", items.length); }
  }));
  return out;
}
/* No more than one start every ms milliseconds, across all workers. */
let slot = 0;
const pace = (ms) => { const t = Math.max(Date.now(), slot); slot = t + ms; return sleep(t - Date.now()); };

/* Each game lists its cards as [id, name, number, set id, extra] and says where each picture is. */
const GAMES = {
  pokemon: {
    ratio: 88 / 63, workers: 24,
    picture: (c) => "https://assets.tcgdex.net/en/" + c[4] + "/low.webp",
    async list() {
      const API = "https://api.tcgdex.net/v2/en", SKIP_SERIES = ["tcgp"]; // digital-only cards
      const [all, sets, ...skip] = await Promise.all([get(API + "/cards"), get(API + "/sets"), ...SKIP_SERIES.map((s) => get(API + "/series/" + s))]);
      if (!all?.length || !sets?.length || skip.some((s) => !s)) return null;
      const banned = new Set(skip.flatMap((s) => s.sets.map((x) => x.id))), setOf = (c) => c.id.slice(0, c.id.length - c.localId.length - 1);
      const names = Object.fromEntries(sets.map((s) => [s.id, [s.name, s.cardCount?.official || null]]));
      const live = all.filter((c) => !banned.has(setOf(c)) && names[setOf(c)]);
      return { listed: live.length, sets: names, cards: live.filter((c) => c.image).map((c) => [c.id, c.name, c.localId, setOf(c), c.image.replace("https://assets.tcgdex.net/en/", "")]) };
    }
  },
  yugioh: {
    // YGOPRODeck asks for at most 20 requests a second, and for sites to host their own copies of pictures.
    ratio: 86 / 59, workers: 8, gap: 70, thumbs: true,
    picture: (c) => "https://images.ygoprodeck.com/images/cards_small/" + c[0] + ".jpg",
    async list() {
      const all = await get("https://db.ygoprodeck.com/api/v7/cardinfo.php");
      if (!all?.data?.length) return null;
      const cards = [], seen = new Set();   // one entry per artwork; the last field is the card it belongs to
      for (const c of all.data) for (const im of c.card_images || []) { const id = String(im.id); if (!seen.has(id)) { seen.add(id); cards.push([id, c.name, "", "", String(c.id)]); } }
      return { listed: cards.length, sets: {}, cards };
    }
  },
  magic: {
    ratio: 88 / 63, workers: 24,
    picture: (c) => "https://cards.scryfall.io/small/front/" + c[0][0] + "/" + c[0][1] + "/" + c[0] + ".jpg",
    async list() {
      const bulk = await get("https://api.scryfall.com/bulk-data"), file = bulk?.data?.find((d) => d.type === "default_cards");
      if (!file) return null;
      console.log("bulk file:", JSON.stringify(file));
      const url = file.download_uri || file.jsonl_download_uri || Object.values(file).find((v) => typeof v === "string" && /^https:\/\/data\.scryfall\.io\//.test(v));
      if (!url) return null;
      const r = await fetch(url, { headers: HEADERS });
      if (!r.ok) return null;
      let stream = Readable.fromWeb(r.body); if (/\.gz(\?|$)/.test(url)) stream = stream.pipe(createGunzip());
      const looks = new Map(), sets = {}; let listed = 0;
      for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {   // one card per line
        const s = line.trim().replace(/^\[(?=\{)/, "").replace(/[,\]]+$/, ""); if (s[0] !== "{") continue;
        const c = JSON.parse(s), face = c.image_uris ? c : (c.card_faces || [])[0] || {};
        if (!c.games?.includes("paper") || c.oversized || c.layout === "art_series" || !face.image_uris || c.image_status === "placeholder" || c.image_status === "missing") continue;
        listed++;
        // Printings that look the same share one fingerprint; the app asks which set it is.
        const key = [c.illustration_id || face.illustration_id || c.id, c.name, c.frame, c.border_color, c.full_art, (c.frame_effects || []).join()].join("|");
        const rank = (c.lang === "en" ? 2 : 0) + (c.promo ? 0 : 1), old = looks.get(key);
        if (!old || rank > old.rank || (rank === old.rank && c.released_at > old.at)) looks.set(key, { rank, at: c.released_at, card: [c.id, c.name, c.collector_number, c.set, ""] });
        sets[c.set] = [c.set_name, null];
      }
      return { listed, sets, cards: [...looks.values()].map((x) => x.card) };
    }
  }
};
const G = GAMES[GAME]; if (!G) { console.error("Unknown game", GAME); process.exit(1); }

const found = await G.list();
if (!found?.cards.length) { console.error("The card list couldn't be read. Nothing written."); process.exit(1); }
console.log(GAME, "printed cards:", found.listed, "to fingerprint:", found.cards.length);

let old = null, oldVec = null;
if (!process.env.REBUILD) try {
  old = JSON.parse(await readFile(DIR + "cards.json", "utf8"));
  oldVec = new Int8Array(await readFile(DIR + "vectors.bin"));
  if (old.version !== VERSION || old.dims !== DIMS || oldVec.length !== old.cards.length * DIMS) old = null;
} catch { old = null; }
const have = new Set(old ? old.cards.map((c) => c[0]) : []);
const fresh = found.cards.filter((c) => !have.has(c[0]));
console.log("new:", fresh.length);
if (fresh.length < MIN_NEW) { console.log("Not enough new cards to save."); process.exit(0); }

const TW = 126, TH = Math.round(126 * G.ratio), FULL = [0, 0, TW, 0, TW, TH, 0, TH];
const decode = async (c, keep) => {
  if (G.gap) await pace(G.gap);
  const buf = await get(G.picture(c), true);
  if (!buf) return null;
  try {
    const { data, info } = await sharp(buf).flatten({ background: "#888" }).resize(TW, TH, { fit: "fill" }).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
    if (keep && G.thumbs) await writeFile(DIR + "thumbs/" + c[0] + ".webp", await sharp(buf).resize(150).webp({ quality: 55 }).toBuffer());
    return { w: info.width, h: info.height, ch: info.channels, data };
  } catch { return null; }
};
await mkdir(DIR + (G.thumbs ? "thumbs" : ""), { recursive: true });
const raws = await pool(fresh, G.workers, async (c) => { const im = await decode(c, true); return im && describe(prepare(im), FULL, new Float32Array(DIMS)); });
const got = fresh.map((c, i) => [c, raws[i]]).filter((x) => x[1]);
console.log("fingerprinted:", got.length);
if (got.length < MIN_NEW) { console.log("Not enough new pictures to save."); process.exit(0); }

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
  cards.push(c);
}
const sets = {};
for (const c of cards) if (c[3]) { const s = found.sets[c[3]] || old?.sets[c[3]]; if (s) sets[c[3]] = s; }
await writeFile(DIR + "vectors.bin", vec);
await writeFile(DIR + "cards.json", JSON.stringify({ version: VERSION, dims: DIMS, updated: new Date().toISOString(), listed: found.listed, stats, sets, cards }));
console.log("Wrote", cards.length, "fingerprints");

const report = await evaluate(new Matcher(vec, stats), cards, (c) => decode(c), Number(process.env.TESTS || 400), G.ratio);
await writeFile(DIR + "report.json", JSON.stringify(report, null, 1));
console.log(JSON.stringify({ tests: report.tests, exact: report.exact, sameArt: report.sameArt, top4: report.top4, ms: report.ms }));

// Can a web page read these price feeds directly? Shown in the job log.
for (const u of ["https://db.ygoprodeck.com/api/v7/cardinfo.php?id=89631139,46986414", "https://api.scryfall.com/cards/named?exact=Shock"]) {
  try { const r = await fetch(u, { headers: { ...HEADERS, origin: "https://illusioment.github.io" } }); console.log(u, r.status, "allow-origin:", r.headers.get("access-control-allow-origin"), (await r.text()).slice(0, 1500)); } catch (e) { console.log(u, e.message); }
}
