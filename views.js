// Switches between the Games and Decks views inside one page, so changing views
// never reloads (or flashes) the page. Each view's code stays in its own file:
// app.js runs the Games view; decks.js and its data (data/decks.js, ~2 MB) load
// the first time the Decks view is opened. The URL hash (#games / #decks) picks
// the view, so links and reloads work.
(() => {
  const loadScript = (src) => new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Couldn't load ${src}`));
    document.body.appendChild(s);
  });
  let decksLoading = null;
  function loadDecks() {
    decksLoading ||= loadScript("data/decks.js").then(() => loadScript("decks.js")).catch((err) => {
      decksLoading = null;
      const status = document.getElementById("deckStatus");
      status.textContent = err.message;
      status.classList.add("error");
    });
    return decksLoading;
  }

  function show() {
    const view = location.hash === "#decks" ? "decks" : "games";
    document.querySelectorAll("[data-view]").forEach((el) => { el.hidden = el.dataset.view !== view; });
    document.querySelectorAll("[data-nav]").forEach((a) => {
      if (a.dataset.nav === view) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    document.title = view === "decks" ? "Magic Pod Metrics · Decks" : "Magic Pod Metrics";
    if (view === "decks") loadDecks();
    window.dispatchEvent(new CustomEvent("viewchange", { detail: view }));
  }

  // Switching views replaces the current history entry instead of adding one, so
  // Back leaves the site rather than stepping through Games/Decks switches. The
  // hash still updates, so a reload stays on the same view.
  document.querySelectorAll("[data-nav]").forEach((a) => a.addEventListener("click", (e) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; // let new-tab clicks through
    e.preventDefault();
    if (location.hash === a.hash) return;
    history.replaceState(null, "", a.hash);
    show();
    window.scrollTo(0, 0);
  }));
  window.addEventListener("hashchange", () => { show(); window.scrollTo(0, 0); }); // hash typed by hand
  // Start fetching the deck data as soon as the pointer reaches the Decks link.
  document.querySelector('[data-nav="decks"]').addEventListener("pointerenter", loadDecks, { once: true });
  show();
})();
