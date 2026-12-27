/* Scan and My Cards. Uses the helpers defined in index.html ($, el, money, image, loadCards, ...).
   The collection is saved in this browser only (localStorage "card-collection"). */
const LOCK = .78, LEAD = .08, SURE = .88;      // how sure the scanner must be before it stops on a card
const CONDITIONS = ["Near mint", "Lightly played", "Moderately played", "Heavily played", "Damaged", "Graded"];
const STALE = 12 * 3600e3;                     // refresh saved prices older than this
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const variantName = (k) => { const s = String(k || "").replace(/([A-Z])/g, " $1").replace(/-/g, " ").toLowerCase().trim(); return s ? s[0].toUpperCase() + s.slice(1) : "Standard"; };
const amount = (v) => { const n = parseFloat(String(v).replace(/[$,\s]/g, "")); return isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null; };
const btn = (cls, text, fn) => { const b = el("button", cls, text); b.type = "button"; b.addEventListener("click", fn); return b; };
const localDay = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };

/* ---------- Saved collection ---------- */
const store = { items: [], days: [] };
function validItem(x) { return x && typeof x === "object" && typeof x.id === "string" && typeof x.uid === "string" && x.qty > 0; }
function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem("card-collection") || "{}");
    store.items = (s.items || []).filter(validItem); store.days = Array.isArray(s.days) ? s.days : [];
  } catch (e) {}
}
function saveStore() {
  recordDay(); countTab();
  try { localStorage.setItem("card-collection", JSON.stringify({ v: 1, items: store.items, days: store.days })); return true; }
  catch (e) { toast("This browser wouldn't save the change. Download a backup before closing."); return false; }
}
function totals() {
  let value = 0, paid = 0, gain = 0, basis = 0, count = 0, unpriced = 0;
  for (const x of store.items) {
    count += x.qty;
    if (x.price != null) value += x.price * x.qty; else unpriced += x.qty;
    if (x.paid != null) { paid += x.paid * x.qty; if (x.price != null) { gain += (x.price - x.paid) * x.qty; basis += x.paid * x.qty; } }
  }
  return { value, paid, gain, basis, count, unpriced };
}
function recordDay() {
  const d = localDay(), t = totals(), last = store.days[store.days.length - 1], row = [d, Math.round(t.value * 100) / 100];
  if (last && last[0] === d) store.days[store.days.length - 1] = row; else if (store.items.length) store.days.push(row);
  if (store.days.length > 800) store.days = store.days.slice(-800);
}
const owned = (id) => store.items.reduce((n, x) => n + (x.id === id ? x.qty : 0), 0);
function countTab() { const n = totals().count; $("cardCount").textContent = n ? n.toLocaleString() : ""; }

let toastTimer;
function toast(text, action, fn) {
  document.querySelectorAll(".toast").forEach((n) => n.remove());
  const t = el("div", "toast"); t.setAttribute("role", "status"); t.appendChild(el("span", null, text));
  if (action) t.appendChild(btn("", action, () => { t.remove(); fn(); }));
  document.body.appendChild(t); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), 6000);
}

/* ---------- Add form, shared by the scanner and the market ---------- */
const byLikely = (v) => ["normal", "holofoil", "reverse-holofoil"].indexOf(v.key) + 1 || 9;
function variantsOf(c) { return [...(c.variants || [])].sort((a, b) => byLikely(a) - byLikely(b)); }
function field(label, input) { const l = el("label", null, label); l.appendChild(input); return l; }
function picker(options, value) { const s = el("select"); options.forEach(([v, t]) => { const o = el("option", null, t); o.value = v; s.appendChild(o); }); s.value = value; return s; }
function numberBox(value, placeholder, mode) { const i = el("input"); i.type = "text"; i.inputMode = mode; i.value = value == null ? "" : value; i.placeholder = placeholder || ""; i.autocomplete = "off"; return i; }
const variantOptions = (vs, current) => {
  const o = vs.map((v) => [v.key, variantName(v.key)]);
  if (!o.some(([k]) => k === (current || ""))) o.push([current || "", variantName(current)]);
  return o;
};
function addForm(c, onPrice, onAdded) {
  const box = el("div"), vs = variantsOf(c), f = el("div", "fields");
  const variant = picker(vs.length ? vs.map((v) => [v.key, variantName(v.key)]) : [["", "Standard"]], vs.length ? vs[0].key : "");
  const cond = picker(CONDITIONS.map((x) => [x, x]), CONDITIONS[0]);
  const qty = numberBox(1, "1", "numeric"), paid = numberBox(null, "Optional", "decimal");
  f.append(field("Version", variant), field("Condition", cond), field("How many", qty), field("Paid each ($)", paid));
  const price = () => { const v = vs.find((x) => x.key === variant.value); return v ? v.market : null; };
  variant.addEventListener("change", () => onPrice && onPrice(price()));
  if (onPrice) onPrice(price());
  const add = btn("primary big", "Add to My Cards", () => {
    const n = Math.min(9999, Math.max(1, parseInt(qty.value, 10) || 1)), p = amount(paid.value);
    const same = store.items.find((x) => x.id === c.id && x.variant === variant.value && x.cond === cond.value && x.paid === p);
    let undo;
    if (same) { same.qty += n; same.price = price() ?? same.price; undo = () => { same.qty -= n; if (same.qty < 1) store.items = store.items.filter((x) => x !== same); }; }
    else {
      const item = { uid: uid(), id: c.id, name: c.name, set: c.set || "", setId: c.setId || "", num: c.num || "", of: c.of || null, rarity: c.rarity || "", img: c.img || "", variant: variant.value, cond: cond.value, qty: n, paid: p, price: price(), at: Date.now(), added: Date.now() };
      store.items.push(item); undo = () => { store.items = store.items.filter((x) => x.uid !== item.uid); };
    }
    const value = (price() || 0) * n;
    if (saveStore()) toast(c.name + " added", "Undo", () => { undo(); scan.added -= n; scan.value -= value; saveStore(); renderSession(); if (view === "cards") renderCards(); });
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    onAdded(n, value);
  });
  box.append(f, add);
  return box;
}

/* ---------- Scanner ---------- */
const scan = { worker: null, cards: null, sets: {}, ready: false, stream: null, busy: false, paused: false, last: null, streak: 0, ignore: null, added: 0, value: 0, seq: 0, wait: new Map(), torch: false, misses: 0 };
const GUIDE_W = 126, FRAME_W = 164, FRAME_H = 230, GUIDE_SHARE = .72;
const hint = (t) => { if ($("hint").textContent !== t) $("hint").textContent = t; };

function startWorker() {
  if (scan.loading) return scan.loading;
  return scan.loading = new Promise((ok, no) => {
    const w = scan.worker = new Worker("worker.js");
    const fail = (m) => { scan.loading = null; w.terminate(); no(new Error(m)); };
    w.onerror = () => fail("worker");
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "ready") { scan.cards = m.cards; scan.sets = m.sets; scan.ready = true; ok(); }
      else if (m.type === "error" && m.during === "load") fail(m.message);
      else { const f = scan.wait.get(m.id); scan.wait.delete(m.id); if (f) f(m); }
    };
    w.postMessage({ type: "load" });
  });
}
function identify(frames) {
  return new Promise((ok) => { const id = ++scan.seq; scan.wait.set(id, ok); scan.worker.postMessage({ type: "scan", id, frames }, frames.map((f) => f.buf)); });
}
const big = document.createElement("canvas"), small = document.createElement("canvas");
/* Cut out the area around the guide, shrunk in two steps so fine print doesn't turn into speckle. */
function grab(src, cx, cy, guideW) {
  const s = guideW / GUIDE_W, w = FRAME_W * s, h = FRAME_H * s;
  big.width = FRAME_W * 2; big.height = FRAME_H * 2; small.width = FRAME_W; small.height = FRAME_H;
  const b = big.getContext("2d"), c = small.getContext("2d", { willReadFrequently: true });
  b.fillStyle = "#555"; b.fillRect(0, 0, big.width, big.height); b.imageSmoothingQuality = "high";
  const z = 2 / s; b.setTransform(z, 0, 0, z, -(cx - w / 2) * z, -(cy - h / 2) * z); b.drawImage(src, 0, 0); b.setTransform(1, 0, 0, 1, 0, 0);
  c.imageSmoothingQuality = "high"; c.drawImage(big, 0, 0, FRAME_W, FRAME_H);
  return { w: FRAME_W, h: FRAME_H, guide: GUIDE_W, buf: c.getImageData(0, 0, FRAME_W, FRAME_H).data.buffer };
}

async function startCamera() {
  const media = navigator.mediaDevices;
  if (!media || !media.getUserMedia) { hint("This browser can't open the camera here. Use a photo instead."); return; }
  if (scan.starting || scan.stream) return;
  scan.starting = true; $("startCam").disabled = true; hint("Opening the camera…");
  let stream;
  try { stream = await media.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 960 } } }); }
  catch (e) {
    hint(e.name === "NotAllowedError" ? "Camera access is turned off for this site. Allow it in your browser's settings, or use a photo." : "No camera could be opened. Use a photo instead.");
    return;
  } finally { scan.starting = false; $("startCam").disabled = false; }
  if (view !== "scan" || document.hidden) { stream.getTracks().forEach((t) => t.stop()); return; }
  scan.stream = stream; scan.wantCam = true;
  const v = $("cam"); v.srcObject = stream; v.hidden = false;
  try { await v.play(); } catch (e) {}
  $("intro").hidden = true; $("stopCam").hidden = false;
  const track = stream.getVideoTracks()[0], caps = track.getCapabilities ? track.getCapabilities() : {};
  $("torch").hidden = !caps.torch; scan.torch = false;
  track.addEventListener("ended", () => stopCamera());
  hint(scan.ready ? "Fit one card inside the frame." : "Loading the card library (about 4 MB, first time only)…");
  try { await startWorker(); } catch (e) { hint("The card library couldn't be loaded. Check your connection, then try again."); stopCamera(); return; }
  resumeScan();
}
function stopCamera(keep) {
  if (scan.stream) scan.stream.getTracks().forEach((t) => t.stop());
  scan.stream = null; if (!keep) scan.wantCam = false;
  $("cam").srcObject = null; $("cam").hidden = true; $("intro").hidden = false; $("stopCam").hidden = true; $("torch").hidden = true;
  $("stage").classList.remove("near", "locked");
}
function resumeScan() {
  scan.paused = false; scan.last = null; scan.streak = 0; scan.misses = 0;
  $("stage").classList.remove("locked", "near"); $("again").hidden = true;
  if (scan.stream) { hint("Fit one card inside the frame."); loop(); }
}
async function loop() {
  if (scan.busy) return;
  scan.busy = true;
  while (scan.stream && !scan.paused && view === "scan") {
    const v = $("cam");
    if (!v.videoWidth) { await new Promise((r) => setTimeout(r, 120)); continue; }
    const box = $("stage").getBoundingClientRect(), k = Math.max(box.width / v.videoWidth, box.height / v.videoHeight);
    const r = await identify([grab(v, v.videoWidth / 2, v.videoHeight / 2, $("stage").querySelector(".guide").offsetWidth / k)]);
    if (!scan.stream || scan.paused) break;
    if (r.type === "error") { hint("The scanner stopped working. Reload the page to try again."); break; }
    onFrame(r);
    await new Promise((f) => setTimeout(f, 60));
  }
  scan.busy = false;
}
function onFrame(r) {
  const top = r.hits[0], good = r.score >= LOCK && r.lead >= LEAD, near = r.score >= LOCK - .12;
  $("stage").classList.toggle("near", near);
  const twins = r.hits.filter((h) => h.twin).map((h) => h.i);
  if (scan.ignore != null) {   // don't re-read the card that was just handled until it leaves the frame
    if (good && twins.includes(scan.ignore)) { hint("Next card, please. For another copy, lift this one away and back."); return; }
    if (!near || good) scan.ignore = null; else return;
  }
  if (!good) {
    scan.streak = 0; scan.last = null; scan.misses++;
    hint(near ? "Almost. Hold steady and tilt away from glare." : scan.misses > 25 ? "Not finding it. Try more light and a plain background, or search by name below." : "Fit one card inside the frame.");
    return;
  }
  scan.misses = 0;
  scan.streak = scan.last != null && twins.includes(scan.last) ? scan.streak + 1 : 1; scan.last = top.i;
  if (scan.streak >= 2 || (r.score >= SURE && r.lead >= LEAD * 2)) lock(r, true);
  else hint("Got it, checking…");
}
function lock(r, sure) {
  scan.paused = true; scan.ignore = r.hits[0].i;
  if (scan.stream) { $("stage").classList.add("locked"); $("again").hidden = false; }
  if (navigator.vibrate) navigator.vibrate(40);
  hint(sure ? "Found it." : "Not certain. Check the match.");
  showFound(r.hits.map((h) => ({ i: h.i, twin: h.twin })), 0, sure);
}
async function usePhoto(file) {
  if (!file) return;
  if (scan.stream) { scan.paused = true; }
  hint("Reading the photo…");
  try { await startWorker(); } catch (e) { hint("The card library couldn't be loaded. Check your connection, then try again."); return; }
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch (e) { hint("That file couldn't be opened as a photo."); return; }
  const fit = Math.min(bmp.width, bmp.height * 63 / 88);
  const r = await identify([1, .8, .63, .5].map((s) => grab(bmp, bmp.width / 2, bmp.height / 2, fit * s)));
  bmp.close();
  if (r.type === "error") { hint("The scanner stopped working. Reload the page to try again."); return; }
  if (r.score < LOCK - .2) { hint("No card found in that photo. Fill most of the picture with one card and keep it upright."); if (scan.stream) $("again").hidden = false; return; }
  lock(r, r.score >= LOCK && r.lead >= LEAD);
}

/* Turn a line of the card library into the fields the rest of the page uses. */
function libCard(i) {
  const [id, name, num, setId, path] = scan.cards[i], s = scan.sets[setId] || [];
  return { id, name, num, setId, set: s[0] || setId, of: s[1] || null, img: path ? "https://assets.tcgdex.net/en/" + path : "", variants: [], usd: null, eur: null };
}
const place = (c) => [c.set, c.num && "#" + c.num + (c.of ? "/" + c.of : "")].filter(Boolean).join(" · ");
async function priced(c) {
  let live = null;
  try { live = (await loadCards([c.id]))[0]; } catch (e) {}
  if (!live && state.market) live = state.market.cards.find((x) => x.id === c.id);
  return live ? { ...live, of: c.of, img: live.img || c.img, set: live.set || c.set } : { ...c, offline: true };
}
let foundSeq = 0;
async function showFound(list, at, sure) {
  const seq = ++foundSeq, base = libCard(list[at].i), box = $("found"), panel = el("div", "panel");
  const head = el("div", "found"), info = el("div");
  const twins = list.filter((x) => x.twin).length > 1;
  const kicker = el("p", "kicker mono" + (sure ? "" : " unsure"), sure ? (twins && !at ? "Check the set" : "Match") : "Best guess");
  const price = el("p", "big-price", "…"), note = el("div", "sub", "TCGplayer market price"), have = owned(base.id);
  info.append(kicker, el("h2", null, base.name), el("div", "sub", place(base)), price, note);
  if (have) info.appendChild(el("div", "sub", "You have " + have + " already"));
  head.append(image(base, "low"), info); head.firstChild.className = "art";
  const form = el("div", "sub"); form.style.margin = "18px 0"; form.textContent = "Getting the price…";
  panel.append(head, form);
  const others = el("div", "others"), choices = el("div", "choices");
  others.append(el("h3", null, twins ? "Same art in other sets, and close matches" : "Not this card?"), choices);
  list.map((x, k) => [x, k]).filter(([, k]) => k !== at).slice(0, 4).forEach(([x, k]) => choices.appendChild(choice(libCard(x.i), () => showFound(list, k, true))));
  panel.append(others);
  box.textContent = ""; box.appendChild(panel);
  if (matchMedia("(max-width: 720px)").matches) box.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  const c = await priced(base);
  if (seq !== foundSeq) return;
  form.className = ""; form.textContent = "";
  form.appendChild(addForm(c, (p) => {
    price.textContent = p != null ? money(p, "USD") : c.eur != null ? money(c.eur, "EUR") : "No price";
    note.textContent = p != null ? "TCGplayer market price" : c.eur != null ? "Cardmarket trend price" : c.offline ? "The price feed couldn't be reached. You can still add it." : "Neither market lists a price.";
  }, (n, value) => {
    scan.added += n; scan.value += value; renderSession();
    box.textContent = "";
    if (scan.stream) { resumeScan(); if (matchMedia("(max-width: 720px)").matches) scrollTo({ top: 0 }); } else { scan.ignore = null; hint("Added. Ready for the next one."); }
  }));
}
function choice(c, fn) {
  const b = btn("mini", null, fn), mid = el("div");
  mid.append(el("div", "name", c.name), el("div", "sub", place(c)));
  b.append(image(c, "low"), mid, el("span"));
  return b;
}
function renderSession() {
  const s = $("session"); s.textContent = "";
  if (scan.added < 1) return;
  s.append("Added this session: ", el("b", null, scan.added + (scan.added === 1 ? " card" : " cards")), ", worth ", el("b", "num", money(Math.max(0, scan.value), "USD")));
}
/* Find by name and/or number in the library: "charizard 4", "pikachu 58/102" */
let findTimer;
async function find() {
  const text = $("finder").value.trim().toLowerCase(), out = $("finderOut");
  if (text.length < 2) { out.textContent = ""; return; }
  if (!scan.ready) { out.textContent = "Loading the card library…"; try { await startWorker(); } catch (e) { out.textContent = "The card library couldn't be loaded."; return; } if ($("finder").value.trim().toLowerCase() !== text) return; }
  const strip = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const words = strip(text).split(/\s+/).map((w) => w.replace(/^#/, "")), hits = [];
  for (let i = 0; i < scan.cards.length; i++) {
    const c = scan.cards[i], s = scan.sets[c[3]] || [], hay = strip(c[1] + " " + (s[0] || "")), num = String(c[2]).toLowerCase().replace(/^0+(?=.)/, "");
    if (words.every((w) => { const [a, b] = w.split("/"), n = a.replace(/^0+(?=.)/, ""); return (num === n && (!b || +b === s[1])) || (!/^\d+(\/\d*)?$/.test(w) && hay.includes(w)); })) hits.push(i);
  }
  out.textContent = "";
  if (!hits.length) { out.appendChild(el("p", "sub", "No card matches that. Try the name and the number, like “pikachu 58”.")); return; }
  const shown = hits.slice(-12).reverse();
  shown.forEach((i) => out.appendChild(choice(libCard(i), () => { $("finder").value = ""; out.textContent = ""; scan.paused = true; if (scan.stream) $("again").hidden = false; showFound([{ i }], 0, true); })));
  if (hits.length > 12) out.appendChild(el("p", "sub", (hits.length - 12) + " more. Add the card number or set to narrow it down."));
}

/* ---------- My Cards ---------- */
const mine = { sort: "value", q: "", open: null, busy: false };
const gainOf = (x) => x.price != null && x.paid != null ? (x.price - x.paid) * x.qty : null;
const signed = (v) => (v > 0 ? "+" : "") + money(v, "USD");
const gainClass = (v) => v == null || Math.abs(v) < .005 ? "flat" : v > 0 ? "up" : "down";
function renderCards() {
  const t = totals(), has = store.items.length > 0;
  $("mineEmpty").hidden = has; $("mineBody").hidden = !has;
  if (!has) return;
  const tiles = $("mineTiles"); tiles.textContent = "";
  const tile = (label, value, note, cls) => { const n = el("div", "tile"); n.append(el("span", "mono", label), el("strong", cls, value), el("small", null, note)); return n; };
  const unique = new Set(store.items.map((x) => x.id)).size;
  tiles.append(
    tile("Worth now", money(t.value, "USD"), t.unpriced ? t.unpriced + " with no US price, not counted" : "TCGplayer market prices"),
    tile("Gain or loss", t.basis || t.gain ? signed(t.gain) : "–", t.basis ? pct(t.gain / t.basis) + " on cards with a paid price" : "Add what you paid to see this", t.basis || t.gain ? gainClass(t.gain) : "flat"),
    tile("Paid", t.paid ? money(t.paid, "USD") : "–", "where you entered it"),
    tile("Cards", t.count.toLocaleString(), unique + (unique === 1 ? " different card" : " different cards"))
  );
  renderValueChart(); renderMineRows(); renderSets();
}
function renderValueChart() {
  const box = $("mineChart"), d = store.days; box.textContent = ""; box.hidden = d.length < 2;
  if (d.length < 2) return;
  const fake = { id: "total", setId: "\u0000mine" };
  state.hist[fake.setId] = { dates: d.map((x) => x[0]), cur: { total: "USD" }, p: { total: d.map((x) => x[1]) } };
  const c = chart(fake); c.querySelector("h3").className = "t-h3"; c.querySelector("h3").textContent = "Collection value"; box.appendChild(c);
}
function renderMineRows() {
  const q = mine.q.toLowerCase(), rows = $("mineRows"); rows.textContent = "";
  const by = { value: (a, b) => (b.price || 0) * b.qty - (a.price || 0) * a.qty, gain: (a, b) => (gainOf(b) ?? -Infinity) - (gainOf(a) ?? -Infinity) || 0, loss: (a, b) => (gainOf(a) ?? Infinity) - (gainOf(b) ?? Infinity) || 0, newest: (a, b) => b.added - a.added, name: (a, b) => a.name.localeCompare(b.name), set: (a, b) => a.set.localeCompare(b.set) || String(a.num).localeCompare(String(b.num), undefined, { numeric: true }) }[mine.sort];
  const list = store.items.filter((x) => !q || (x.name + " " + x.set + " " + x.num).toLowerCase().includes(q)).sort(by);
  if (!list.length) { rows.appendChild(el("div", "state", "None of your cards match that.")); return; }
  list.forEach((x) => {
    const open = mine.open === x.uid, row = el("article", "t-row" + (open ? " open" : "")), g = gainOf(x);
    const head = btn("t-head", null, () => { mine.open = open ? null : x.uid; renderMineRows(); }); head.setAttribute("aria-expanded", String(open));
    const mid = el("div"); mid.append(el("div", "name", x.name + (x.qty > 1 ? " ×" + x.qty : "")), el("div", "sub", place(x)), el("div", "sub", [variantName(x.variant), x.cond].join(" · ")));
    const right = el("div", "right num", x.price != null ? money(x.price * x.qty, "USD") : "No price");
    if (g != null) right.appendChild(el("span", gainClass(g), signed(g)));
    head.append(image(x, "low"), mid, right); row.appendChild(head);
    if (open) row.appendChild(editor(x));
    rows.appendChild(row);
  });
}
function editor(x) {
  const box = el("div", "t-edit"), f = el("div", "fields");
  const variant = picker(variantOptions(x.prices || [], x.variant), x.variant || "");
  const cond = picker(CONDITIONS.map((c) => [c, c]), x.cond), qty = numberBox(x.qty, "1", "numeric"), paid = numberBox(x.paid, "Optional", "decimal");
  f.append(field("Version", variant), field("Condition", cond), field("How many", qty), field("Paid each ($)", paid));
  const a = el("div", "form-actions");
  a.append(
    btn("primary big", "Save", () => {
      x.variant = variant.value; x.cond = cond.value; x.qty = Math.min(9999, Math.max(1, parseInt(qty.value, 10) || 1)); x.paid = amount(paid.value);
      const v = (x.prices || []).find((p) => p.key === x.variant); if (v) x.price = v.market;
      mine.open = null; saveStore(); renderCards();
    }),
    btn("ghost big", "Price history", async () => {
      location.hash = "market"; showView("market"); showList(x.name, [], null, "price"); state.loading = true; renderList();
      let c = []; try { c = await loadCards([x.id]); } catch (e) {}
      if (!c.length && state.market) c = state.market.cards.filter((y) => y.id === x.id);
      state.loading = false; state.empty = "The price feed couldn't be reached. Check your connection and try again."; state.cards = c; state.open = x.id; renderList(); loadHistory();
    }),
    btn("ghost big", "Remove", () => {
      const i = store.items.indexOf(x); store.items.splice(i, 1); mine.open = null; saveStore(); renderCards();
      toast(x.name + " removed", "Undo", () => { store.items.splice(i, 0, x); saveStore(); renderCards(); });
    }));
  box.append(f, a);
  return box;
}
function renderSets() {
  const box = $("mineSets"), m = new Map(); box.textContent = "";
  for (const x of store.items) { if (!x.of || !x.setId) continue; const s = m.get(x.setId) || { name: x.set, of: x.of, nums: new Set() }; const n = parseInt(x.num, 10); if (String(x.num).match(/^\d+$/) && n <= x.of) s.nums.add(n); m.set(x.setId, s); }
  const list = [...m.values()].filter((s) => s.nums.size).sort((a, b) => b.nums.size / b.of - a.nums.size / a.of).slice(0, 12);
  if (!list.length) return;
  box.appendChild(el("h2", null, "Set progress"));
  list.forEach((s) => { const r = el("div", "t-set"), t = el("div", "track"), f = el("div", "fill"); f.style.width = s.nums.size / s.of * 100 + "%"; t.appendChild(f); r.append(el("div", null, s.name), t, el("div", "num", s.nums.size + "/" + s.of)); box.appendChild(r); });
}
async function refreshPrices(force) {
  if (mine.busy || !store.items.length) return;
  const ids = [...new Set(store.items.filter((x) => force || !x.at || !x.prices || Date.now() - x.at > STALE).map((x) => x.id))];
  if (!ids.length) return;
  mine.busy = true; $("refresh").disabled = true; let ok = 0;
  for (let i = 0; i < ids.length; i += 12) {
    $("refresh").textContent = "Updating " + Math.min(i + 12, ids.length) + " of " + ids.length;
    let got = []; try { got = await loadCards(ids.slice(i, i + 12)); } catch (e) {}
    for (const c of got) { ok++; for (const x of store.items) if (x.id === c.id) {
      x.prices = c.variants.map((v) => ({ key: v.key, market: v.market })); x.at = Date.now();
      if (!x.variant && c.variants.length) x.variant = variantsOf(c)[0].key;
      const v = c.variants.find((y) => y.key === x.variant); if (v) x.price = v.market;
      if (c.rarity) x.rarity = c.rarity;
    } }
    if (!got.length && !ok) break;
  }
  mine.busy = false; $("refresh").disabled = false; $("refresh").textContent = "Update prices";
  saveStore(); if (view === "cards" && !mine.open) renderCards();
  if (!ok) toast("Prices couldn't be updated. Showing the last ones saved.");
}
function download(name, type, text) { const a = el("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); }
function exportCsv() {
  const q = (v) => { let s = v == null ? "" : String(v); if (/^[=+@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = [["Card", "Set", "Number", "Rarity", "Version", "Condition", "Quantity", "Paid each (USD)", "Price each (USD)", "Value (USD)", "Added", "Card ID"]];
  store.items.forEach((x) => rows.push([x.name, x.set, x.num, x.rarity, variantName(x.variant), x.cond, x.qty, x.paid, x.price, x.price == null ? null : (x.price * x.qty).toFixed(2), new Date(x.added).toISOString().slice(0, 10), x.id]));
  download("my-cards-" + localDay() + ".csv", "text/csv", "\ufeff" + rows.map((r) => r.map(q).join(",")).join("\r\n"));
}
async function restore(file) {
  if (!file) return;
  let data; try { data = JSON.parse(await file.text()); } catch (e) {}
  const items = data && Array.isArray(data.items) ? data.items.filter(validItem) : null;
  if (!items) { toast("That isn't a backup file from this app."); return; }
  const have = new Set(store.items.map((x) => x.uid)), fresh = items.filter((x) => !have.has(x.uid)); store.items.push(...fresh);
  const days = new Map((Array.isArray(data.days) ? data.days : []).concat(store.days)); store.days = [...days].sort((a, b) => a[0] < b[0] ? -1 : 1);
  saveStore(); renderCards(); toast(fresh.length ? fresh.length + (fresh.length === 1 ? " entry" : " entries") + " restored" : "Everything in that backup is already here.");
}

/* ---------- Views ---------- */
let view = "";
function showView(v) {
  if (view === v) return;
  view = v;
  for (const [k, id] of [["scan", "viewScan"], ["cards", "viewCards"], ["market", "viewMarket"]]) {
    $(id).hidden = k !== v;
    const a = document.querySelector('.tabs a[href="#' + k + '"]'); if (k === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
  $("stamp").hidden = v !== "market"; scrollTo({ top: 0 });
  if (v !== "scan" && scan.stream) stopCamera(true);
  if (v === "scan" && scan.wantCam) startCamera();
  if (v === "cards") { renderCards(); refreshPrices(false); }
}
const fromHash = () => { const h = location.hash.slice(1); return ["scan", "cards", "market"].includes(h) ? h : store.items.length ? "cards" : "scan"; };
addEventListener("hashchange", () => showView(fromHash()));
document.addEventListener("visibilitychange", () => { if (document.hidden) { if (scan.stream) stopCamera(true); } else if (view === "scan" && scan.wantCam) startCamera(); });
addEventListener("storage", (e) => { if (e.key === "card-collection") { loadStore(); countTab(); if (view === "cards") renderCards(); } });

$("startCam").addEventListener("click", startCamera);
$("stopCam").addEventListener("click", () => { stopCamera(); hint(""); });
$("again").addEventListener("click", () => { foundSeq++; $("found").textContent = ""; resumeScan(); scrollTo({ top: 0 }); });
$("torch").addEventListener("click", async () => { try { scan.torch = !scan.torch; await scan.stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: scan.torch }] }); $("torch").setAttribute("aria-pressed", String(scan.torch)); } catch (e) {} });
$("photo").addEventListener("change", (e) => { usePhoto(e.target.files[0]); e.target.value = ""; });
document.querySelectorAll("[data-photo]").forEach((b) => b.addEventListener("click", () => $("photo").click()));
$("finder").addEventListener("input", () => { clearTimeout(findTimer); findTimer = setTimeout(find, 180); });
$("mineFilter").addEventListener("input", (e) => { mine.q = e.target.value.trim(); renderMineRows(); });
$("mineSort").addEventListener("change", (e) => { mine.sort = e.target.value; renderMineRows(); });
$("refresh").addEventListener("click", () => refreshPrices(true));
$("csv").addEventListener("click", exportCsv);
$("backup").addEventListener("click", () => download("my-cards-backup-" + localDay() + ".json", "application/json", JSON.stringify({ app: "card-tracker", v: 1, items: store.items, days: store.days })));
document.querySelectorAll("[data-restore]").forEach((b) => b.addEventListener("click", () => $("restoreFile").click()));
$("restoreFile").addEventListener("change", (e) => { restore(e.target.files[0]); e.target.value = ""; });

loadStore(); countTab(); showView(fromHash());
