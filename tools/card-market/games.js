/* The three card games: where each one's card library, pictures and prices come from.
   load(refs) takes [{id, api}] and returns cards in the shape the rest of the page uses:
   {id, game, name, set, setId, of, num, rarity, img, variants: [{key, label, market, ...}], usd, eur}. */
const usd = (v) => { const n = parseFloat(v); return isFinite(n) && n > 0 ? n : null; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const GAMES = {
  pokemon: {
    name: "Pokémon", lock: .78, ratio: 88 / 63, data: "../../data/scan/", example: "charizard 4", source: "TCGplayer market price",
    img: (c) => c[4] ? "https://assets.tcgdex.net/en/" + c[4] : "",
    async load(refs) {
      const got = await loadCards(refs.map((r) => r.id));
      if (state.market) for (const r of refs) if (!got.some((c) => c.id === r.id)) { const s = state.market.cards.find((c) => c.id === r.id); if (s) got.push({ ...s }); }
      return got.map((c) => ({ ...c, game: "pokemon" }));
    }
  },
  yugioh: {
    name: "Yu-Gi-Oh!", lock: .75, ratio: 86 / 59, data: "../../data/scan/yugioh/", example: "dark magician", source: "YGOPRODeck price for this printing",
    printLabel: "Set code (printed under the picture)",
    img: (c) => "../../data/scan/yugioh/thumbs/" + c[0] + ".webp",
    async load(refs) {
      const out = [], ids = [...new Set(refs.map((r) => r.api || r.id))], by = new Map();
      for (let i = 0; i < ids.length; i += 40) {
        if (i) await pause(200);
        const r = await getJSON("https://db.ygoprodeck.com/api/v7/cardinfo.php?id=" + ids.slice(i, i + 40).map(encodeURIComponent).join(","));
        for (const c of r.data || []) by.set(String(c.id), c);
      }
      for (const r of refs) {
        const c = by.get(String(r.api || r.id)); if (!c) continue;
        const low = usd((c.card_prices || [{}])[0].tcgplayer_price), seen = new Set(), prints = [];
        for (const s of c.card_sets || []) {
          const key = s.set_code + "|" + s.set_rarity; if (seen.has(key)) continue; seen.add(key);
          const p = usd(s.set_price);
          prints.push({ key, label: s.set_code + " · " + s.set_rarity, set: s.set_name, num: s.set_code, rarity: s.set_rarity, market: p ?? low, approx: p == null });
        }
        prints.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
        out.push({ id: r.id, api: String(c.id), game: "yugioh", name: c.name, set: "", setId: "", num: "", of: null, rarity: "", img: GAMES.yugioh.img([r.id]), usd: low, eur: null,
          variants: [{ key: "", label: "Not sure", set: "", num: "", rarity: "", market: low, approx: true }, ...prints] });
      }
      return out;
    }
  },
  magic: {
    name: "Magic", lock: .80, ratio: 88 / 63, data: "../../data/scan/magic/", example: "lightning bolt", source: "TCGplayer market price",
    printLabel: "Set (check the symbol and number)",
    img: (c) => "https://cards.scryfall.io/small/front/" + c[0][0] + "/" + c[0][1] + "/" + c[0] + ".jpg",
    from(c) {
      const p = c.prices || {}, face = (c.card_faces || [])[0] || {};
      const variants = [["normal", "usd"], ["foil", "usd_foil"], ["etched", "usd_etched"]].map(([key, k]) => ({ key, market: usd(p[k]) }))
        .filter((v) => v.market != null || (c.finishes || []).includes(v.key === "normal" ? "nonfoil" : v.key));
      return { id: c.id, game: "magic", name: c.name, set: c.set_name, setId: c.set, num: c.collector_number, of: null, rarity: c.rarity ? c.rarity[0].toUpperCase() + c.rarity.slice(1) : "",
        img: GAMES.magic.img([c.id]), tcg: c.tcgplayer_id, art: c.illustration_id || face.illustration_id, more: c.prints_search_uri, year: (c.released_at || "").slice(0, 4),
        variants, usd: variants.reduce((a, v) => a ?? v.market, null), eur: usd(p.eur) };
    },
    async load(refs) {
      const out = [];
      for (let i = 0; i < refs.length; i += 75) {
        if (i) await pause(150);
        const r = await fetch("https://api.scryfall.com/cards/collection", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ identifiers: refs.slice(i, i + 75).map((x) => ({ id: x.id })) }) });
        if (!r.ok) throw new Error("HTTP " + r.status);
        out.push(...((await r.json()).data || []).map(GAMES.magic.from));
      }
      return out;
    },
    /* Every paper printing of this card, the ones with the same picture first. */
    async prints(card) {
      const list = []; let url = card.more;
      if (!url || !/^https:\/\/api\.scryfall\.com\//.test(url)) return [card];
      for (let page = 0; url && page < 4; page++) {
        await pause(120);
        const r = await getJSON(url); list.push(...(r.data || []).filter((c) => (c.games || []).includes("paper"))); url = r.has_more ? r.next_page : null;
      }
      const all = list.map(GAMES.magic.from); if (!all.some((c) => c.id === card.id)) all.unshift(card);
      return [...all.filter((c) => c.art === card.art), ...all.filter((c) => c.art !== card.art)];
    }
  }
};
const gameOf = (x) => GAMES[x.game] ? x.game : "pokemon";
