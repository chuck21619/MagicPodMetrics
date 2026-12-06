// Pulls every public Commander deck for each pod member from Archidekt and writes
// data/decks.js for the Decks view. Run from the repo root:
//   node scripts/fetch-decks.mjs          only downloads decks changed since the last run
//   node scripts/fetch-decks.mjs --full   re-downloads every deck from Archidekt
// Either way, prices and Commander legality come fresh from Scryfall's daily card file:
// each card is priced at its cheapest paper printing, and decks that aren't
// close to a Commander deck are marked so the page leaves them out.
// A GitHub Action runs it nightly with --full (.github/workflows/refresh-decks.yml).
import { writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";

const PLAYERS = [
  { name: "chuck", archidekt: "chuck21619" },
  { name: "dustin", archidekt: "godot-12" },
  { name: "pk", archidekt: "PapaKiloWhiskey" },
];
const MIN_SIZE = 90; // skip unfinished / empty decks
const OUT = "data/decks.js";
const API = "https://archidekt.com/api";
const DELAY_MS = 350; // be polite to Archidekt
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Roles, from the Scryfall tagger tags Archidekt includes on each card.
const ROLES = {
  ramp: (t, land) => !land && t.has("ramp"),
  draw: (t, land) => !land && t.has("draw"),
  removal: (t, land) => !land && t.has("removal") && !t.has("sweeper"),
  wipe: (t, land) => !land && (t.has("sweeper") || t.has("board wipe")),
  tutor: (t, land) => !land && t.has("tutor") && !t.has("tutor-land"),
};
const COLOR = { White: "W", Blue: "U", Black: "B", Red: "R", Green: "G" };
const TYPE_ORDER = ["Creature", "Planeswalker", "Battle", "Instant", "Sorcery", "Artifact", "Enchantment", "Land"];

async function getJson(url) {
  let status;
  for (let attempt = 1; attempt <= 7; attempt++) {
    const res = await fetch(url, { headers: { "User-Agent": "MagicPodMetrics/1.0", Accept: "application/json" } });
    if (res.ok) return res.json();
    status = res.status;
    if (status !== 429 && status < 500) throw new Error(`${status} ${res.statusText} for ${url}`);
    const wait = (Number(res.headers.get("retry-after")) || 5 * attempt) * 1000; // rate limited: back off
    console.log(`  ${status} from Archidekt, retrying in ${wait / 1000}s`);
    await sleep(wait);
  }
  throw new Error(`Gave up on ${url} (last status ${status})`);
}

async function listDecks(username) {
  const decks = [];
  let url = `${API}/decks/v3/?ownerUsername=${encodeURIComponent(username)}&pageSize=50`;
  while (url) {
    const page = await getJson(url.replace(/^http:/, "https:"));
    decks.push(...page.results);
    url = page.next;
    await sleep(DELAY_MS);
  }
  return decks.filter((d) => d.deckFormat === 3 && d.size >= MIN_SIZE && !d.private);
}

function slimCard(e) {
  const o = e.card.oracleCard, f0 = o.faces?.[0] || {};
  const types = o.types?.length ? o.types : f0.types || [];
  const land = types.includes("Land");
  const tags = new Set([...(o.oTags || []), ...(o.inheritedTags || [])]);
  return {
    name: o.name,
    cmc: o.cmc,
    type: TYPE_ORDER.find((t) => types.includes(t)) || types[0] || "Other",
    ci: COLORS_STR((o.colorIdentity || []).map((x) => COLOR[x])),
    basic: (o.superTypes?.length ? o.superTypes : f0.superTypes || []).includes("Basic") || undefined,
    roles: Object.keys(ROLES).filter((r) => ROLES[r](tags, land)),
    gc: o.gameChanger || undefined,
    salt: o.salt ? +o.salt.toFixed(2) : undefined,
    price: e.card.prices?.tcg || e.card.prices?.ck || 0,
    img: e.card.uid,
  };
}
function COLORS_STR(arr) { return "WUBRG".split("").filter((c) => arr.includes(c)).join(""); }

function loadPrevious() {
  if (process.argv.includes("--full") || !existsSync(OUT)) return null;
  try {
    const txt = readFileSync(OUT, "utf8");
    const prev = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
    return prev.version === 2 ? prev : null;
  } catch { return null; }
}

const prev = loadPrevious();
const prevDecks = new Map((prev?.decks || []).map((d) => [d.id, d]));
const cards = {};
const decks = [];
let fetched = 0;

for (const player of PLAYERS) {
  const list = await listDecks(player.archidekt);
  console.log(`${player.name}: ${list.length} commander decks`);
  for (const d of list) {
    const old = prevDecks.get(d.id);
    if (old && old.updatedAt === d.updatedAt) {
      for (const [k] of old.cards) cards[k] = prev.cards[k];
      decks.push({ ...old, name: d.name, featured: d.featured || d.customFeatured || old.featured });
      continue;
    }
    const full = await getJson(`${API}/decks/${d.id}/`);
    fetched++;
    const included = new Set(full.categories.filter((c) => c.includedInDeck).map((c) => c.name));
    const premier = new Set(full.categories.filter((c) => c.isPremier).map((c) => c.name));
    const counts = new Map(), commanders = [];
    for (const e of full.cards) {
      if (e.deletedAt) continue;
      const primary = e.categories?.[0];
      if (primary && !included.has(primary)) continue;
      const k = e.card.oracleCard.id;
      cards[k] ||= slimCard(e);
      counts.set(k, (counts.get(k) || 0) + e.quantity);
      if ((e.categories || []).some((c) => premier.has(c))) commanders.push(k);
    }
    decks.push({
      id: full.id,
      owner: player.name,
      name: full.name,
      updatedAt: full.updatedAt,
      bracket: full.edhBracket || undefined,
      featured: full.featured || full.customFeatured || undefined,
      commanders,
      cards: [...counts],
    });
    process.stdout.write(`  ${full.name}\n`);
    await sleep(DELAY_MS);
  }
}

// ---- Scryfall: cheapest printing and Commander legality ---------------------
// Streams Scryfall's "default cards" file (every printing, ~80 MB gzipped) and keeps,
// for each card name in our decks: the lowest paper price across all printings
// (nonfoil, foil or etched), its Commander legality, and whether the card says a
// deck can have any number of copies.
const NOT_CARDS = new Set(["token", "double_faced_token", "emblem", "art_series", "vanguard", "scheme", "planar"]);
const LEGAL_RANK = { banned: 3, legal: 2, restricted: 1, not_legal: 0 };
async function loadScryfall(names) {
  const list = await getJson("https://api.scryfall.com/bulk-data");
  const bulk = list.data.find((b) => b.type === "default_cards");
  const res = await fetch(bulk.jsonl_download_uri || bulk.download_uri, { headers: { "User-Agent": "MagicPodMetrics/1.0" } });
  if (!res.ok) throw new Error(`${res.status} downloading Scryfall card data`);
  const info = new Map();
  const handle = (line) => {
    if (!line.trim()) return;
    const c = JSON.parse(line);
    if (!names.has(c.name) || NOT_CARDS.has(c.layout) || c.set_type === "memorabilia") return;
    const e = info.get(c.name) || { price: Infinity, legal: "not_legal", any: false };
    const legal = c.legalities?.commander || "not_legal";
    if (LEGAL_RANK[legal] > LEGAL_RANK[e.legal]) e.legal = legal; // banned wins, then legal
    const text = c.oracle_text ?? (c.card_faces || []).map((f) => f.oracle_text || "").join("\n");
    if (/a deck can have (any number of|up to \w+) cards named/i.test(text)) e.any = true;
    if (c.games?.includes("paper") && !c.digital && !c.oversized && c.border_color !== "gold") {
      for (const k of ["usd", "usd_foil", "usd_etched"]) {
        const v = parseFloat(c.prices?.[k]);
        if (v > 0 && v < e.price) e.price = v;
      }
    }
    info.set(c.name, e);
  };
  let buf = "";
  for await (const chunk of res.body.pipeThrough(new DecompressionStream("gzip")).pipeThrough(new TextDecoderStream())) {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); }
  }
  handle(buf);
  return info;
}

const scry = await loadScryfall(new Set(Object.values(cards).map((c) => c.name)));
let unmatched = 0;
for (const c of Object.values(cards)) {
  const s = scry.get(c.name);
  if (!s) { unmatched++; continue; } // keep Archidekt's price for the printing in the deck
  if (Number.isFinite(s.price)) c.price = s.price;
}

// Counted if it's close to a Commander deck: 97–103 cards counting the commander(s),
// no cards Commander doesn't allow at all (banned cards are fine), singleton (basics
// and "any number" cards aside), and inside the commander's color identity. Cards
// Scryfall doesn't know are given the benefit of the doubt.
function deckProblem(d) {
  const size = d.cards.reduce((s, [, q]) => s + q, 0);
  if (size < 97 || size > 103) return `${size} cards`;
  if (!d.commanders.length) return "no commander";
  const ci = new Set(d.commanders.flatMap((k) => cards[k].ci.split("")));
  for (const [k, q] of d.cards) {
    const c = cards[k], s = scry.get(c.name);
    if (s?.legal === "not_legal") return `${c.name} isn't allowed in Commander`;
    if (q > 1 && !c.basic && !s?.any) return `${q} copies of ${c.name}`;
    if ([...c.ci].some((x) => !ci.has(x))) return `${c.name} is outside the commander's colors`;
  }
  return undefined;
}
for (const d of decks) {
  delete d.illegal;
  const problem = deckProblem(d);
  if (problem) d.illegal = problem;
}
const illegal = decks.filter((d) => d.illegal);
console.log(`Scryfall: priced ${Object.keys(cards).length - unmatched} cards (${unmatched} not found). ${illegal.length} decks left out:`);
for (const d of illegal) console.log(`  ${d.owner} · ${d.name}: ${d.illegal}`);

// One deck / card per line so day-to-day git diffs stay small.
const J = JSON.stringify;
const body = (fetchedAt) =>
  `window.DECK_DATA = {"version":2,"fetchedAt":${J(fetchedAt)},"players":${J(PLAYERS)},\n"decks":[\n` +
  decks.map(J).join(",\n") + `\n],\n"cards":{\n` +
  Object.keys(cards).sort((a, b) => a - b).map((k) => `${J(k)}:${J(cards[k])}`).join(",\n") + `\n}};\n`;
// Keep the old timestamp when nothing changed, so a quiet night makes no commit.
// Compare against the file on disk even with --full, which skips loading it above.
const prevText = existsSync(OUT) ? readFileSync(OUT, "utf8") : "";
const prevFetchedAt = /"fetchedAt":("[^"]*")/.exec(prevText)?.[1];
const unchanged = !!prevFetchedAt && prevText === body(JSON.parse(prevFetchedAt));
mkdirSync("data", { recursive: true });
if (!unchanged) writeFileSync(OUT, body(new Date().toISOString()));
console.log(`${unchanged ? "No changes to" : "Wrote"} ${OUT}: ${decks.length} decks (${fetched} downloaded, ${decks.length - fetched} unchanged), ${Object.keys(cards).length} unique cards`);
