# Magic Pod Metrics

A dashboard of win rates and other stats from our Magic: The Gathering game log
(a public Google Sheet). It reads the sheet live in the browser, so there's no
build step and no backend.

## Run it

- Double-click `index.html`, **or**
- `node serve.js` and open http://localhost:8765

## Updating

The page reads the whole log when it loads, then checks it again
whenever you switch back to the tab and after you log a game. It redraws only if
the log changed.

## Logging games from the site

The **+ Log a game** button adds a game straight to the sheet. A Google Apps
Script attached to the sheet does the writing, and a passcode you choose keeps
strangers from adding games. Setup takes one time, about 5 minutes:

1. Open the sheet and go to **Extensions > Apps Script**.
2. Replace everything in `Code.gs` with [apps-script/Code.gs](apps-script/Code.gs) and save.
3. Click **Project Settings** (gear icon) > **Script properties** > **Add script property**:
   name `PASSCODE`, value: whatever passcode the pod will use. (Keep it out of this repo.)
4. Click **Deploy > New deployment**, pick type **Web app**, set
   *Execute as*: **Me** and *Who has access*: **Anyone**, then **Deploy**.
   Approve the permission prompt (it asks to edit your spreadsheets).
5. Copy the **Web app URL** (ends in `/exec`) into `APPS_SCRIPT_URL` at the top
   of `app.js`, then commit and push.

Each device asks for the passcode once and remembers it. If you later edit
`Code.gs`, use **Deploy > Manage deployments > Edit > New version** so the URL
stays the same.

## Log format it expects

One row per game, with a header row and a column per player:

| Date | Winner | First | Note | chuck | dustin | pk |
|---|---|---|---|---|---|---|
| 3/7/2026 | dustin | | | ikra shadiqi | leonardo + april o'neal | roxanne |
| 7/21/2026 | chuck, pk | | | mad | mad | mad |
| 10/25/2026 | | | did not finish | scryfall random | sefris precon | -1/-1 precon |
| 11/26/2026 | pk | chuck | | kykar | mad | roxanne |

- **Winner**: one name, or several separated by commas for a shared win.
  Blank (or `dnf`, `no one`) = no winner; those games are left out of win rates.
- **First**: who took the first turn. Blank = not recorded. (Date, Winner, First and
  Note are found by name, so their order doesn't matter as long as they come before
  the player columns.)
- **Player columns**: the deck that player used. Blank = they sat out.
  `unknown` = they played but the deck wasn't recorded.
- **Date**: leave it blank if the date isn't known. Undated games count everywhere
  except Wins by month and the game-night count.
- **Guests**: anyone not in `CORE_PLAYERS` (top of app.js) is hidden unless the
  site's Guests toggle is on.
- Partners or a second commander go in the same cell, joined with `+`.
- A deck named `mad` counts as a "Mad" game; a deck with `precon` in its name
  counts as a precon.
- New player: add a column on the right (the form does this automatically).

## Config

The sheet ID and rolling-window size are at the top of `app.js`.
The sheet must stay shared as "anyone with the link can view".

## Hosting

It's a static site, so GitHub Pages (or Netlify) can serve it as-is.

## Decks page

`decks.html` shows stats across every public Commander deck (90+ cards) the pod
has on Archidekt. Players and their Archidekt usernames are listed at the top of
[scripts/fetch-decks.mjs](scripts/fetch-decks.mjs).

Archidekt doesn't allow browsers on other sites to read its API, so the deck
data is downloaded ahead of time into `data/decks.js`. A GitHub Action
([.github/workflows/refresh-decks.yml](.github/workflows/refresh-decks.yml))
does this every night and commits the file only if something changed. To run it
sooner, open the repo's **Actions** tab > **Refresh deck data** > **Run workflow**,
or run it locally and push:

```
node scripts/fetch-decks.mjs          # only decks changed since the last run
node scripts/fetch-decks.mjs --full   # everything, including fresh prices
```

Role counts (ramp, draw, removal…) come from the Scryfall card tags Archidekt
returns. Prices are TCGplayer market prices.
