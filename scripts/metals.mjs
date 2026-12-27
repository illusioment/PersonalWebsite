/* Metals data job.
   Runs on GitHub's servers once a day (see .github/workflows/metals-data.yml) and writes data/metals.json
   for the Metals Desk.

   RULE FOR THIS FILE: only add a source whose published terms allow automated access, business use and
   republishing. This file is public, so everything in it is being republished. That rules out exchange
   prices (LME, COMEX), Nasdaq quotes, IMF data and news feeds; the desk links to those instead.

     World Bank commodity prices   monthly world prices in dollars. Creative Commons Attribution 4.0
     BLS producer price indexes    monthly US indexes. Public API; the desk shows the notice BLS asks for
     Census import statistics      what US importers paid, monthly. Public API; the desk shows Census's notice
     Federal Reserve H.10          daily broad dollar index. US government work
     CFTC Commitments of Traders   weekly futures positions, no prices. US government work
     Federal Register              official notices on metals tariffs and trade cases. US government work

   If a source fails, the last good copy of that section is kept and the failure is noted. */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import XLSX from "xlsx";

const UA = "PersonalWebsite metals desk (https://github.com/illusioment/PersonalWebsite)";
const errors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, opts = {}) {
  for (let a = 1; ; a++) {
    try {
      const r = await fetch(url, { ...opts, headers: { "user-agent": UA, accept: "*/*", ...(opts.headers || {}) }, signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r;
    } catch (e) { if (a >= 3) throw e; await sleep(1500 * a); }
  }
}
const num = (s) => { const v = parseFloat(String(s ?? "").replace(/[$,\s]/g, "")); return isFinite(v) ? v : null; };
const now = new Date(), iso = now.toISOString(), daysAgo = (n) => new Date(now - n * 864e5).toISOString().slice(0, 10);
let old = {}; try { old = JSON.parse(await readFile("data/metals.json", "utf8")); } catch {}
const checked = { ...(old.checked || {}) };
async function section(key, label, fn) {
  try { const v = await fn(); checked[key] = iso; console.log("OK  ", key, JSON.stringify(v).length, "bytes"); return v; }
  catch (e) { errors.push(label + " could not be read"); console.log("FAIL", key, e.message); return old[key] || null; }
}

/* ---------- World Bank: monthly world prices ---------- */
const WORLD = { copper: /^copper$/i, aluminum: /^aluminum$/i, zinc: /^zinc$/i, nickel: /^nickel$/i, lead: /^lead$/i, tin: /^tin$/i, ironore: /^iron ore/i };
const world = await section("world", "World Bank prices", async () => {
  const page = await (await get("https://www.worldbank.org/en/research/commodity-markets")).text();
  const link = (page.match(/https?:\/\/thedocs\.worldbank\.org\/[^"'\s]+CMO-Historical-Data-Monthly\.xlsx/i) || [])[0];
  if (!link) throw new Error("no link to the monthly file");
  console.log("     ", link);
  const wb = XLSX.read(Buffer.from(await (await get(link)).arrayBuffer())), sheet = wb.Sheets["Monthly Prices"];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true });
  const head = rows.findIndex((r) => r.filter((c) => /^copper$/i.test(String(c ?? "").trim())).length), names = rows[head], units = rows[head + 1] || [], out = {};
  for (const [k, re] of Object.entries(WORLD)) {
    const col = names.findIndex((n) => re.test(String(n ?? "").replace(/\*+/g, "").trim())); if (col < 0) continue;
    const data = rows.filter((r) => /^\d{4}M\d{2}$/.test(String(r[0] ?? ""))).map((r) => [r[0].slice(0, 4) + "-" + r[0].slice(5), num(r[col])]).filter((r) => r[1] != null && r[0] >= "2015-01").map((r) => [r[0], +r[1].toFixed(2)]);
    if (data.length) { out[k] = { unit: String(units[col] || "").replace(/[()]/g, ""), rows: data }; console.log("     ", k, out[k].unit, data.length, data[data.length - 1].join(" ")); }
  }
  if (!out.copper || !out.aluminum) throw new Error("copper or aluminum missing");
  return out;
});

/* ---------- BLS: US producer price indexes (version 1 of the API, which needs no registration) ---------- */
const PPI = [
  ["WPU101", "Iron and steel", "steel"], ["WPU1017", "Steel mill products", "steel"],
  ["WPU101707", "Cold rolled steel sheet and strip", "steel"], ["WPU1012", "Iron and steel scrap", "steel"],
  ["WPU102502", "Copper and brass mill shapes", "copper"], ["WPU102301", "Copper base scrap", "copper"], ["WPU102501", "Aluminum mill shapes", "aluminum"],
  // Industry indexes that matter to a US sheet and coil distributor. The six digits are the industry's NAICS code.
  ["PCU331110331110", "Iron and steel mills (mill selling prices)", "steel"],
  ["PCU331221331221", "Cold-rolled steel shapes", "steel"], ["PCU332322332322", "Sheet metal work", "steel"],
  ["PCU331420331420", "Copper rolling, drawing and extruding", "copper"]
];
const ppi = await section("ppi", "BLS producer price indexes", async () => {
  const y = now.getUTCFullYear();
  const j = await (await get("https://api.bls.gov/publicAPI/v1/timeseries/data/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ seriesid: PPI.map((p) => p[0]), startyear: String(y - 7), endyear: String(y) }) })).json(), out = {};
  for (const s of (j.Results && j.Results.series) || []) {
    const meta = PPI.find((p) => p[0] === s.seriesID), rows = s.data.filter((d) => /^M(0[1-9]|1[0-2])$/.test(d.period) && num(d.value) != null).map((d) => [d.year + "-" + d.period.slice(1), num(d.value)]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    if (meta && rows.length) out[s.seriesID] = { name: meta[1], metal: meta[2], rows };
  }
  if (Object.keys(out).length < 5) throw new Error(JSON.stringify(j.message || j.status));
  console.log("     ", Object.entries(out).map(([k, v]) => k + " " + v.rows.length + " " + v.rows[v.rows.length - 1].join("=")).join(" | "));
  return out;
});

/* ---------- Census: average value of US imports, dollars per tonne before duty and freight ---------- */
const IMPORTS = [["7403", "Refined copper", "copper"], ["7409", "Copper sheet and strip", "copper"], ["7601", "Unwrought aluminum", "aluminum"], ["7606", "Aluminum sheet and plate", "aluminum"],
  ["7208", "Hot-rolled steel sheet", "steel"], ["7209", "Cold-rolled steel sheet", "steel"], ["7210", "Coated steel sheet (galvanized, painted)", "steel"]];
// Census needs a free key (api.census.gov/data/key_signup.html), saved as the repository secret CENSUS_API_KEY.
const imports = !process.env.CENSUS_API_KEY ? old.imports || null : await section("imports", "Census import values", async () => {
  const key = process.env.CENSUS_API_KEY ? "&key=" + process.env.CENSUS_API_KEY : "", out = {};
  for (const [hs, name, metal] of IMPORTS) {
    const r = await get("https://api.census.gov/data/timeseries/intltrade/imports/hs?get=I_COMMODITY,CON_VAL_MO,CON_QY1_MO,UNIT_QY1&COMM_LVL=HS10&I_COMMODITY=" + hs + "*&time=from+" + (now.getUTCFullYear() - 5) + "-01" + key), text = await r.text();
    if (text[0] !== "[") throw new Error("not data: " + text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 160));
    const [h, ...rows] = JSON.parse(text), c = (n) => h.indexOf(n), sum = {};
    for (const x of rows) { if (String(x[c("UNIT_QY1")]).toUpperCase() !== "KG") continue; const t = x[c("time")], v = num(x[c("CON_VAL_MO")]), q = num(x[c("CON_QY1_MO")]); if (!v || !q) continue; const s = sum[t] || (sum[t] = [0, 0]); s[0] += v; s[1] += q; }
    const series = Object.entries(sum).map(([t, [v, q]]) => [t, Math.round(v / q * 1000), Math.round(q / 1000)]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    if (series.length) { out[hs] = { name, metal, rows: series }; console.log("     ", hs, name, series.length, series[series.length - 1].join(" ")); }
    await sleep(400);
  }
  if (!Object.keys(out).length) throw new Error("no rows");
  return out;
});

/* ---------- Federal Reserve: broad dollar index ---------- */
const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const dollar = await section("dollar", "Federal Reserve dollar index", async () => {
  const html = await (await get("https://www.federalreserve.gov/releases/h10/summary/jrxwtfb_nb.htm")).text(), rows = [];
  for (const m of html.matchAll(/(\d{1,2})-([A-Z]{3})-(\d{2})\s*<\/t[hd]>\s*<td[^>]*>\s*([\d.]+)/gi)) { const mo = MON.indexOf(m[2].toUpperCase()) + 1; if (mo) rows.push(["20" + m[3] + "-" + String(mo).padStart(2, "0") + "-" + m[1].padStart(2, "0"), num(m[4])]); }
  const keep = rows.filter((r) => r[0] >= daysAgo(1900)).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (keep.length < 200) throw new Error("only " + keep.length + " rows of " + rows.length + "; " + html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 200));
  console.log("     ", keep.length, keep[keep.length - 1].join(" "));
  return keep;
});

/* ---------- CFTC: who holds copper, aluminum and steel futures (positions only, no prices) ---------- */
const COT = { copper: ["085692", "COMEX copper"], aluminum: ["191693", "Aluminum Midwest premium"], steel: ["192651", "US hot-rolled coil"] };
const cot = await section("cot", "CFTC futures positions", async () => {
  const out = {};
  for (const [k, [code, name]] of Object.entries(COT)) {
    const q = new URLSearchParams({ cftc_contract_market_code: code, $order: "report_date_as_yyyy_mm_dd DESC", $limit: "160", $select: "report_date_as_yyyy_mm_dd,open_interest_all,m_money_positions_long_all,m_money_positions_short_all,prod_merc_positions_long,prod_merc_positions_short" });
    const j = await (await get("https://publicreporting.cftc.gov/resource/72hh-3qpy.json?" + q)).json();
    // [week, open interest, funds long, funds short, producers and users long, producers and users short]
    const rows = j.map((x) => [x.report_date_as_yyyy_mm_dd.slice(0, 10), ...["open_interest_all", "m_money_positions_long_all", "m_money_positions_short_all", "prod_merc_positions_long", "prod_merc_positions_short"].map((f) => num(x[f]))]).filter((r) => r[1] > 0 && r.every((v) => v != null)).reverse();
    if (rows.length > 20) { out[k] = { name, rows }; console.log("     ", k, rows.length, rows[rows.length - 1].join(" ")); }
  }
  if (!out.copper) throw new Error("no copper rows");
  return out;
});

/* ---------- Federal Register: official notices ---------- */
const WORDS = { copper: /\bcopper\b/i, aluminum: /\balumin(i)?um\b/i, steel: /\bsteel\b|\biron\b/i };
const notices = await section("notices", "Federal Register notices", async () => {
  const seen = new Map();
  for (const [metal, term] of [["copper", "copper"], ["aluminum", "aluminum"], ["steel", "steel"], ["", '"section 232"']]) {
    const q = new URLSearchParams({ per_page: "60", order: "newest", "conditions[term]": term, "conditions[publication_date][gte]": daysAgo(120) });
    ["title", "html_url", "publication_date", "type", "document_number", "abstract", "agencies"].forEach((f) => q.append("fields[]", f));
    ["international-trade-administration", "international-trade-commission", "industry-and-security-bureau", "executive-office-of-the-president", "u-s-customs-and-border-protection", "trade-representative-office-of-united-states"].forEach((a) => q.append("conditions[agencies][]", a));
    const j = await (await get("https://www.federalregister.gov/api/v1/documents.json?" + q)).json();
    for (const d of j.results || []) {
      const hit = Object.keys(WORDS).filter((m) => WORDS[m].test(d.title)), about = d.title + " " + (d.abstract || "");
      if (!hit.length && !/section 232|metal/i.test(about)) continue;
      seen.set(d.document_number, { t: d.title.slice(0, 260), u: d.html_url, d: d.publication_date, k: d.type, a: ((d.agencies || []).slice(-1)[0] || {}).name || "", m: hit.length ? hit : Object.keys(WORDS).filter((m) => WORDS[m].test(about)) });
    }
    await sleep(300);
  }
  const list = [...seen.values()].sort((a, b) => (a.d < b.d ? 1 : -1)).slice(0, 80);
  if (!list.length) throw new Error("nothing found");
  console.log("     ", list.length, list.slice(0, 4).map((n) => n.d + " " + n.t.slice(0, 80)).join(" || "));
  return list;
});

if (!world && !ppi) { console.error("Nothing could be read. Nothing written."); process.exit(1); }
const body = { world, ppi, imports, dollar, cot, notices }, same = Object.keys(body).every((k) => JSON.stringify(old[k] ?? null) === JSON.stringify(body[k])) && JSON.stringify(old.errors) === JSON.stringify(errors);
await mkdir("data", { recursive: true });
await rm("data/metals-live.json", { force: true });
// Save when something changed, or once a week so the page can show that the job is still running.
if (!same || !old.updated || now - new Date(old.updated) > 7 * 864e5) await writeFile("data/metals.json", JSON.stringify({ updated: iso, checked, ...body, errors }));
console.log(same ? "unchanged" : "rewritten", "| errors:", errors.join("; ") || "none");
