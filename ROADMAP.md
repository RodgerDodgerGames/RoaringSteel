# Roadmap

Features planned for Roaring Steel but not yet scheduled. Each entry says what
is wanted, why, and how the game gets by without it for now.

## Ferries

**What:** Ferry routes that carry trains across water too wide to bridge, so
towns on islands far offshore, such as Nantucket (BosWash) or Key West (South
Atlantic), can be reached. Ferry lines would run between fixed ports, with
their own building cost and a turn's delay to cross.

**Why:** Track may only bridge a short stretch of water (see `bridges` in
`src/config/game.js`), so no player can lay track to a town on such an island.

**For now:** Towns that track cannot reach are left off the board once the grid
is built (see `src/composables/reachableTowns.js`). Adding ferries would bring
those towns back.

## Online multiplayer

**What:** Playing people on other devices, in either of two ways:
- **Asynchronous:** each player takes their turn when it suits them, and the
  next player is told it's theirs, as in correspondence chess.
- **Real-time:** everyone online at once.

**Why:** Today everyone in a game shares one device, or plays bots.

**Needs:**
- A server that holds each game and checks every move.
- A way to know who's who: accounts, or invite links.
- Notifications, for asynchronous turns.
- The game's rules moved into plain JavaScript that runs on the server as well
  as in the browser.

Asynchronous comes first; real-time builds on the same server. Its likely home
is Cloudflare Durable Objects, on the Workers Paid plan.

**For now:** Pass-and-play on one device, and bots.

## Historical data

**What:** Players pick a past year of data for a board, where every source has
that year:
- Annual NLCD land cover: from 1985.
- ACS 5-year populations: from 2009.
- QWI jobs: from the 1990s in most states.

**Why:** The same board in an earlier year has different towns, industries and
terrain, which makes for different games.

**Needs:** Live building (see "Prebuilt boards" in `README.md`), which stays
alongside the prebuilt boards: those are built from the latest data only. The
game already ties every source to one window of years (see
`src/composables/setup/dataWindow.js`), so picking an earlier window is the
place to start.

**For now:** The latest data only.
