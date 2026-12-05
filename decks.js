// Decks view of index.html; views.js loads this file the first time the view opens.
// Data comes from data/decks.js, which scripts/fetch-decks.mjs writes from Archidekt
// (a GitHub Action runs it nightly). The palette picker, info popovers and chart
// hover-dimming reset are shared with the Games view and live in app.js.
(() => {
const DATA = window.DECK_DATA;
const COLORS = ["W", "U", "B", "R", "G"];
const COLOR_NAME = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green", C: "Colorless" };
const TYPES = ["Creature", "Planeswalker", "Battle", "Instant", "Sorcery", "Artifact", "Enchantment", "Land"];
const ROLES = [["ramp", "Ramp"], ["draw", "Card draw"], ["removal", "Removal"], ["wipe", "Board wipes"], ["tutor", "Tutors"]];
const PLAYER_KEY = "magicpod.deckPlayer";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const cap = (s) => (s.length <= 2 ? s.toUpperCase() : s.charAt(0).toUpperCase() + s.slice(1));
const money = (n) => "$" + Math.round(n).toLocaleString();
const money2 = (n) => "$" + n.toFixed(2);
const fix2 = (n) => (Number.isFinite(n) ? n.toFixed(2) : "–");
const avg = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);
const pct = (part, whole) => (whole ? (100 * part) / whole : 0);
const imgUrl = (uid) => `https://cards.scryfall.io/normal/front/${uid[0]}/${uid[1]}/${uid}.jpg`;
const pips = (ci) => `<span class="pips">${(ci ? ci.split("") : ["C"]).map((c) => `<span class="pip ${c}" title="${COLOR_NAME[c]}">${c}</span>`).join("")}</span>`;
function css(name) { return getComputedStyle(document.querySelector(".viz-root")).getPropertyValue(name).trim(); }

if (!DATA) { $("deckStatus").textContent = "No deck data yet. Run node scripts/fetch-decks.mjs"; return; }
// Decks that aren't Commander-legal (wrong size, banned cards…) are left out; fetch-decks.mjs marks them.
const DECKS = DATA.decks.filter((d) => !d.illegal);
const hiddenCount = DATA.decks.length - DECKS.length;
const PLAYERS = DATA.players.map((p) => p.name); // same order as the games page: chuck, dustin, pk
let colorMap = {};
const assignColors = () => { colorMap = Object.fromEntries(PLAYERS.map((p, i) => [p, css(`--series-${i + 1}`)])); };
const swatch = (p) => `<span class="swatch" style="background:${colorMap[p]}"></span>${esc(cap(p))}`;

// ---- Per-deck metrics ---------------------------------------------------
const metrics = DECKS.map((deck) => {
  const m = { deck, total: 0, lands: 0, creatures: 0, mvSum: 0, spells: 0, price: 0, salt: 0, gc: [], roles: {} };
  ROLES.forEach(([k]) => (m.roles[k] = 0));
  const cmdr = new Set(deck.commanders.map(String));
  const ci = new Set();
  for (const [k, q] of deck.cards) {
    const c = DATA.cards[k];
    m.total += q; m.price += c.price * q; m.salt += (c.salt || 0) * q;
    if (c.gc) m.gc.push(c.name);
    if (c.type === "Land") m.lands += q;
    if (c.type === "Creature") m.creatures += q;
    if (c.type !== "Land" && !cmdr.has(String(k))) { m.mvSum += c.cmc * q; m.spells += q; }
    c.roles.forEach((r) => (m.roles[r] += q));
    if (cmdr.has(String(k)) || !cmdr.size) c.ci.split("").forEach((x) => ci.add(x));
  }
  m.ci = COLORS.filter((x) => ci.has(x)).join("");
  m.avgMv = m.spells ? m.mvSum / m.spells : NaN;
  m.commander = deck.commanders.map((k) => DATA.cards[k].name).join(" + ");
  return m;
});

// ---- Chart helpers (same look as the games page) -------------------------
const charts = {};
function baseOptions() {
  Chart.defaults.color = css("--text-secondary");
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.borderColor = css("--grid");
  return {
    responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
    plugins: {
      legend: {
        position: "top", align: "start",
        labels: {
          boxWidth: 10, boxHeight: 10, useBorderRadius: true, borderRadius: 3,
          generateLabels: (chart) => Chart.defaults.plugins.legend.labels.generateLabels(chart).map((l) => {
            const base = chart.data.datasets[l.datasetIndex]?.baseColor;
            if (base) { l.fillStyle = base; l.strokeStyle = base; }
            return l;
          }),
        },
      },
      tooltip: { padding: 10, cornerRadius: 6, boxPadding: 4 },
    },
  };
}
function draw(id, config) { charts[id]?.destroy(); charts[id] = new Chart($(id), config); }
const DIM_ALPHA = "4d";
const dim = (color) => (ctx) => { const h = ctx.chart.$hoverIndex; return h == null || ctx.dataIndex === h ? color : color + DIM_ALPHA; };
function dimOnHover(evt, active, chart) {
  const idx = active.length ? active[0].index : null;
  if (idx !== chart.$hoverIndex) { chart.$hoverIndex = idx; chart.update("none"); }
}
document.addEventListener("pointerdown", (e) => {
  for (const chart of Object.values(charts)) {
    if (!chart || e.target === chart.canvas) continue;
    if (!chart.tooltip?.getActiveElements().length && chart.$hoverIndex == null) continue;
    chart.$hoverIndex = null; chart.setActiveElements([]); chart.tooltip.setActiveElements([], { x: 0, y: 0 }); chart.update("none");
  }
});
// Own name, so it doesn't replace the Games view's "beside" positioner.
Chart.Tooltip.positioners.besideDeck = function (items) {
  if (!items.length) return false;
  const chart = this.chart, area = chart.chartArea, w = this.width || 160, gap = 10;
  if (chart.options.indexAxis === "y") {
    const right = Math.max(...items.map((i) => i.element.x)), y = items[0].element.y;
    if (right + gap + w <= chart.width) return { x: right + gap, y, xAlign: "left", yAlign: "center" };
    return { x: right, y: y + items[0].element.height / 2 + 4, xAlign: "right", yAlign: "top" };
  }
  const left = Math.min(...items.map((i) => i.element.x - i.element.width / 2));
  const right = Math.max(...items.map((i) => i.element.x + i.element.width / 2));
  const top = Math.max(area.top, Math.min(Math.min(...items.map((i) => i.element.y)), area.bottom - (this.height || 80)));
  if (right + gap + w <= chart.width) return { x: right + gap, y: top, xAlign: "left", yAlign: "top" };
  return { x: left - gap, y: top, xAlign: "right", yAlign: "top" };
};
// Grouped vertical bars: one dataset per player.
function groupedBars(id, labels, players, valueOf, { unit = "", detail } = {}) {
  const opts = baseOptions(), surface = css("--surface-1");
  draw(id, {
    type: "bar",
    data: {
      labels,
      datasets: players.map((p) => ({
        label: cap(p), data: labels.map((_, i) => +valueOf(p, i).toFixed(1)),
        baseColor: colorMap[p], backgroundColor: dim(colorMap[p]), hoverBackgroundColor: dim(colorMap[p]),
        borderRadius: 4, borderSkipped: "start", borderColor: surface, borderWidth: { left: 1, right: 1 },
      })),
    },
    options: {
      ...opts, onHover: dimOnHover, interaction: { mode: "index", intersect: false },
      plugins: {
        ...opts.plugins, legend: { ...opts.plugins.legend, display: players.length > 1 },
        tooltip: { ...opts.plugins.tooltip, position: "besideDeck", callbacks: { label: (c) => ` ${cap(players[c.datasetIndex])}: ${c.raw}${unit}${detail ? `  (${detail(players[c.datasetIndex], c.dataIndex)})` : ""}` } },
      },
      scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { callback: (v) => v + unit } } },
    },
  });
}
// Horizontal bars, one per player: share of that player's decks running the card.
function cardBars(id, rows, players) {
  const opts = baseOptions(), surface = css("--surface-1");
  draw(id, {
    type: "bar",
    data: {
      labels: rows.map((u) => u.c.name),
      datasets: players.map((p) => ({
        label: cap(p), data: rows.map((u) => +u.share(p).toFixed(1)),
        baseColor: colorMap[p], backgroundColor: dim(colorMap[p]), hoverBackgroundColor: dim(colorMap[p]),
        borderRadius: 4, borderSkipped: "start", borderColor: surface, borderWidth: { top: 1, bottom: 1 }, categoryPercentage: 0.8, barPercentage: 0.9,
      })),
    },
    options: {
      ...opts, indexAxis: "y", onHover: dimOnHover, interaction: { mode: "index", intersect: false },
      plugins: {
        ...opts.plugins, legend: { ...opts.plugins.legend, display: players.length > 1 },
        tooltip: { ...opts.plugins.tooltip, position: "besideDeck", callbacks: { label: (c) => { const p = players[c.datasetIndex]; return ` ${cap(p)}: ${c.raw}%  (${rows[c.dataIndex].byPlayer[p] || 0} of ${decksOf(p).length} decks)`; } } },
      },
      scales: {
        x: { beginAtZero: true, suggestedMax: 10, ticks: { callback: (v) => v + "%" }, grid: { color: css("--grid") } },
        y: { grid: { display: false }, ticks: { color: css("--text-primary"), autoSkip: false } },
      },
    },
  });
}

// ---- Rendering ----------------------------------------------------------
let selected = localStorage.getItem(PLAYER_KEY);
if (!PLAYERS.includes(selected)) selected = "all";
let sort = { key: "updated", dir: -1 };
const cardFilter = { q: "", type: "", min: 2 };

const players = () => (selected === "all" ? PLAYERS : [selected]);
const decksOf = (p) => metrics.filter((m) => m.deck.owner === p);
const visible = () => metrics.filter((m) => players().includes(m.deck.owner));

function cardUsage(ms) {
  const usage = new Map();
  for (const m of ms) for (const [k] of m.deck.cards) {
    const c = DATA.cards[k];
    if (c.basic) continue;
    if (!usage.has(k)) usage.set(k, { c, decks: [], byPlayer: {} });
    const u = usage.get(k);
    u.decks.push(m.deck);
    u.byPlayer[m.deck.owner] = (u.byPlayer[m.deck.owner] || 0) + 1;
  }
  for (const u of usage.values()) u.share = (p) => pct(u.byPlayer[p] || 0, decksOf(p).length);
  return [...usage.values()];
}

function renderPlayerPick() {
  $("playerPick").innerHTML = ["all", ...PLAYERS].map((p) => `
    <label class="pal-opt"><input type="radio" name="player" value="${p}" ${p === selected ? "checked" : ""} />${p === "all" ? "Everyone" : swatch(p)}</label>`).join("");
}

function render() {
  assignColors();
  renderPlayerPick();
  const ps = players(), ms = visible(), usage = cardUsage(ms);
  const tile = (label, value, hint = "") => `<div class="tile"><div class="label">${label}</div><div class="value">${value}</div>${hint ? `<div class="hint">${hint}</div>` : ""}</div>`;
  $("tiles").innerHTML = [
    tile("Decks", ms.length),
    tile("Avg deck price", money(avg(ms.map((m) => m.price)) || 0)),
    tile("Avg mana value", fix2(avg(ms.map((m) => m.avgMv).filter(Number.isFinite)))),
    tile("Avg lands", fix2(avg(ms.map((m) => m.lands)))),
    tile("Game changers per deck", fix2(avg(ms.map((m) => m.gc.length)))),
  ].join("");

  // By player
  $("byPlayerCard").hidden = ps.length === 1;
  $("byPlayer").innerHTML = `<thead><tr><th>Player</th><th class="n">Decks</th><th class="n">Avg mana value</th><th class="n">Avg lands</th><th class="n">Avg price</th><th class="n">Avg salt</th><th class="n">Decks with game changers</th><th>Top color</th><th>Priciest deck</th></tr></thead><tbody>` +
    ps.map((p) => {
      const d = decksOf(p);
      const top = COLORS.map((c) => [c, d.filter((m) => m.ci.includes(c)).length]).sort((a, b) => b[1] - a[1])[0];
      const priciest = [...d].sort((a, b) => b.price - a.price)[0];
      const player = DATA.players.find((x) => x.name === p);
      return `<tr><td class="win"><a href="https://archidekt.com/u/${esc(player.archidekt)}" target="_blank" rel="noopener">${swatch(p)}</a></td><td class="n">${d.length}</td><td class="n">${fix2(avg(d.map((m) => m.avgMv).filter(Number.isFinite)))}</td><td class="n">${fix2(avg(d.map((m) => m.lands)))}</td><td class="n">${money(avg(d.map((m) => m.price)) || 0)}</td><td class="n">${fix2(avg(d.map((m) => m.salt)))}</td><td class="n">${Math.round(pct(d.filter((m) => m.gc.length).length, d.length))}%</td><td>${top ? `${pips(top[0])} <span class="muted">${Math.round(pct(top[1], d.length))}%</span>` : ""}</td><td>${priciest ? `${esc(priciest.deck.name)} <span class="muted">${money(priciest.price)}</span>` : ""}</td></tr>`;
    }).join("") + "</tbody>";

  // Distribution charts (share of each player's decks, so deck counts don't skew them)
  const share = (p, test) => pct(decksOf(p).filter(test).length, decksOf(p).length);
  const count = (p, test) => `${decksOf(p).filter(test).length} of ${decksOf(p).length} decks`;
  groupedBars("colorChart", COLORS.map((c) => COLOR_NAME[c]), ps, (p, i) => share(p, (m) => m.ci.includes(COLORS[i])), { unit: "%", detail: (p, i) => count(p, (m) => m.ci.includes(COLORS[i])) });
  const sizes = ["Colorless", "Mono", "Two", "Three", "Four", "Five"];
  groupedBars("sizeChart", sizes, ps, (p, i) => share(p, (m) => m.ci.length === i), { unit: "%", detail: (p, i) => count(p, (m) => m.ci.length === i) });
  const mv = [[0, 2.75, "Under 2.75"], [2.75, 3, "2.75–3"], [3, 3.25, "3–3.25"], [3.25, 3.5, "3.25–3.5"], [3.5, 3.75, "3.5–3.75"], [3.75, 99, "3.75+"]];
  const inMv = (i) => (m) => m.avgMv >= mv[i][0] && m.avgMv < mv[i][1];
  groupedBars("mvChart", mv.map((b) => b[2]), ps, (p, i) => share(p, inMv(i)), { unit: "%", detail: (p, i) => count(p, inMv(i)) });
  groupedBars("roleChart", ROLES.map((r) => r[1]), ps, (p, i) => avg(decksOf(p).map((m) => m.roles[ROLES[i][0]])) || 0);

  // Ranked by the average share across the players shown, so each player counts equally.
  const meanShare = (u) => avg(ps.map((p) => u.share(p)));
  const byShare = usage.map((u) => [u, meanShare(u)]).sort((a, b) => b[1] - a[1] || a[0].c.name.localeCompare(b[0].c.name)).map(([u]) => u);
  cardBars("topCardsChart", byShare.slice(0, 12), ps);
  cardBars("gcChart", byShare.filter((u) => u.c.gc).slice(0, 12), ps);

  renderDeckTable();
  renderCardTable(usage);
  const updated = new Date(DATA.fetchedAt);
  $("deckStatus").textContent = `${metrics.length} Commander-legal decks${hiddenCount ? ` (${hiddenCount} others left out)` : ""} · updated ${updated.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${updated.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

const DECK_COLS = [
  { key: "art", label: "", html: (m) => (m.deck.featured ? `<img class="thumb" loading="lazy" src="${esc(m.deck.featured)}" alt="" />` : "") },
  { key: "name", label: "Deck", val: (m) => m.deck.name.toLowerCase(), html: (m) => `<a href="https://archidekt.com/decks/${m.deck.id}" target="_blank" rel="noopener">${esc(m.deck.name)}</a><div class="muted">${esc(m.commander)}</div>` },
  { key: "owner", label: "Player", val: (m) => m.deck.owner, html: (m) => swatch(m.deck.owner) },
  { key: "ci", label: "Colors", val: (m) => m.ci.length * 10 + COLORS.indexOf(m.ci[0] || "W"), html: (m) => pips(m.ci) },
  { key: "mv", label: "Avg MV", n: true, val: (m) => m.avgMv, html: (m) => fix2(m.avgMv) },
  { key: "lands", label: "Lands", n: true, val: (m) => m.lands },
  { key: "creatures", label: "Creatures", n: true, val: (m) => m.creatures },
  ...ROLES.map(([k, label]) => ({ key: k, label, n: true, val: (m) => m.roles[k] })),
  { key: "gc", label: "Game changers", n: true, val: (m) => m.gc.length, html: (m) => (m.gc.length ? `<span title="${esc(m.gc.join(", "))}">${m.gc.length}</span>` : "0") },
  { key: "salt", label: "Salt", n: true, val: (m) => m.salt, html: (m) => m.salt.toFixed(1) },
  { key: "price", label: "Price", n: true, val: (m) => m.price, html: (m) => money(m.price) },
  { key: "updated", label: "Updated", n: true, val: (m) => m.deck.updatedAt, html: (m) => m.deck.updatedAt.slice(0, 10) },
];
function renderDeckTable() {
  const col = DECK_COLS.find((c) => c.key === sort.key);
  const rows = [...visible()].sort((a, b) => { const x = col.val(a), y = col.val(b); return (x > y ? 1 : x < y ? -1 : 0) * sort.dir; });
  $("deckTable").innerHTML = `<thead><tr>${DECK_COLS.map((c) => `<th class="${c.n ? "n" : ""}" ${c.val ? `data-sort="${c.key}"` : ""}>${c.label}${sort.key === c.key ? (sort.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead><tbody>` +
    rows.map((m) => `<tr>${DECK_COLS.map((c) => `<td class="${c.n ? "n" : ""}">${c.html ? c.html(m) : c.val(m)}</td>`).join("")}</tr>`).join("") + "</tbody>";
}
$("deckTable").addEventListener("click", (e) => {
  const th = e.target.closest("th[data-sort]"); if (!th) return;
  const k = th.dataset.sort;
  sort = { key: k, dir: sort.key === k ? -sort.dir : (k === "name" || k === "owner" ? 1 : -1) };
  renderDeckTable();
});

let lastUsage = [];
function renderCardTable(usage = lastUsage) {
  lastUsage = usage;
  const q = cardFilter.q.toLowerCase();
  const rows = usage.filter((u) => (!q || u.c.name.toLowerCase().includes(q)) && (!cardFilter.type || u.c.type === cardFilter.type) && u.decks.length >= cardFilter.min)
    .sort((a, b) => b.decks.length - a.decks.length || b.c.price - a.c.price || a.c.name.localeCompare(b.c.name));
  $("cardCount").textContent = `${rows.length.toLocaleString()} cards${rows.length > 300 ? " (showing 300)" : ""}`;
  const ps = players();
  $("cardTable").innerHTML = `<thead><tr><th>Card</th><th>Type</th><th class="n">MV</th><th>Colors</th><th class="n">Price</th><th class="n">Decks</th>${ps.length > 1 ? ps.map((p) => `<th class="n pcol" style="--pc:${colorMap[p]}">${esc(cap(p))}</th>`).join("") : ""}</tr></thead><tbody>` +
    rows.slice(0, 300).map((u) => `<tr><td class="win" data-img="${u.c.img}">${esc(u.c.name)}${u.c.gc ? `<span class="tag gc-tag" title="Game Changer">GC</span>` : ""}</td><td class="cmd">${u.c.type}</td><td class="n">${u.c.type === "Land" ? "" : u.c.cmc}</td><td>${pips(u.c.ci)}</td><td class="n">${money2(u.c.price)}</td><td class="n" title="${esc(u.decks.map((d) => `${d.name} (${cap(d.owner)})`).join("\n"))}">${u.decks.length}</td>${ps.length > 1 ? ps.map((p) => `<td class="n">${u.byPlayer[p] || ""}</td>`).join("") : ""}</tr>`).join("") + "</tbody>";
}
$("cardType").innerHTML += TYPES.map((t) => `<option>${t}</option>`).join("");
let searchTimer;
$("cardSearch").addEventListener("input", (e) => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { cardFilter.q = e.target.value; renderCardTable(); }, 150); });
$("cardType").addEventListener("change", (e) => { cardFilter.type = e.target.value; renderCardTable(); });
$("cardMin").addEventListener("change", (e) => { cardFilter.min = +e.target.value; renderCardTable(); });

// Card image on hover
const preview = $("cardPreview");
document.addEventListener("mouseover", (e) => {
  const el = e.target.closest("[data-img]");
  if (el) { preview.querySelector("img").src = imgUrl(el.dataset.img); preview.hidden = false; }
});
document.addEventListener("mouseout", (e) => { if (e.target.closest("[data-img]") && !e.relatedTarget?.closest?.("[data-img]")) preview.hidden = true; });
document.addEventListener("mousemove", (e) => {
  if (preview.hidden) return;
  const w = 250, h = 345;
  const x = e.clientX + 20 + w > innerWidth ? e.clientX - w - 20 : e.clientX + 20;
  preview.style.left = x + "px"; preview.style.top = Math.max(8, Math.min(e.clientY - h / 2, innerHeight - h - 8)) + "px";
});

// Draw only while the view is showing (charts can't measure a hidden canvas). A
// change made while it's hidden, such as a new palette, redraws on the next visit.
const view = document.querySelector('section[data-view="decks"]');
let stale = true;
function requestRender() { stale = true; if (!view.hidden) { stale = false; render(); } }
window.addEventListener("viewchange", (e) => { if (e.detail === "decks" && stale) requestRender(); });
$("playerPick").addEventListener("change", (e) => { selected = e.target.value; localStorage.setItem(PLAYER_KEY, selected); render(); });
// app.js applies the palette; this just redraws in the new colors.
document.querySelectorAll("input[name=palette]").forEach((r) => r.addEventListener("change", requestRender));
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", requestRender);

requestRender();
})();
