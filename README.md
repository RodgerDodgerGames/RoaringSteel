# roaring-steel

This is a browser-based version of the legendary railroad building board game [Empire Builder](https://boardgamegeek.com/boardgame/168/empire-builder). Since this is the internet, this game will update the locations and commodities according to the latest available data from the US Census and the US Department of Labor. Play versus your friends or play solo against computer players. Either way, have fun building your railroad empire.

## Installation

Run `npm install roaring-steel`

## Architecture

The app is built with [Vite](https://vitejs.dev/) and [Vue](https://vuejs.org/). [Bulma](https://bulma.io/) is used as a CSS framework.

## Development

```sh
npm install
npm run dev        # dev server at localhost:5173
npm run test:run   # test suite
npm run build      # production build
```

See [docs/workflow.md](docs/workflow.md) for how work moves from issue to merge, and
[docs/codebase_analysis.md](docs/codebase_analysis.md) for a technical analysis of the codebase (dated December 2025).

## Deploying

The site is static files served by Cloudflare (Workers static assets). GitHub
Actions (`.github/workflows/ci.yml`) lints, tests and builds every push to `dev`
and `main`, then deploys that same build:

| Branch | Site | Cloudflare Worker |
|---|---|---|
| `main` | https://roaringsteel.com (`www.` redirects there) | `roaring-steel` |
| `dev` | https://dev.roaringsteel.com (preview, not listed by search engines) | `roaring-steel-preview` |

A failed lint, test or build means no deploy. Settings live in `wrangler.jsonc`;
response headers (caching, security, the preview's `noindex`) in `public/_headers`.

To try the built site locally the way Cloudflare serves it:

```sh
npm run build
npx wrangler dev --env=""       # as roaringsteel.com, at localhost:8787
npx wrangler dev --env preview  # as the preview site
```

### Rolling back

The fast way is to put the previous deploy back on Cloudflare while a fix is
made. This needs a Cloudflare login (`npx wrangler login`) the first time:

```sh
npx wrangler deployments list --env=""      # production; each deploy is labeled with its commit
npx wrangler rollback --env=""              # back to the previous deploy
npx wrangler rollback <version-id> --env="" # or to a chosen one
```

Use `--env preview` instead of `--env=""` for the preview site. A rollback lasts
until the next push to that branch deploys again, so follow it with the real
fix: revert the bad commit on `dev` (`git revert <commit> && git push`), which
redeploys the preview, then release `dev` to `main` with a PR as usual.

### One-time setup

These are done once, by the repository owner.

1. **API token for GitHub Actions.** Create a Cloudflare API token from the
   "Edit Cloudflare Workers" template, limited to this account and the
   roaringsteel.com zone. Store it, and the account ID (on the dashboard's
   Workers overview page), in GitHub:

   ```sh
   gh secret set CLOUDFLARE_API_TOKEN
   gh secret set CLOUDFLARE_ACCOUNT_ID
   ```

   The first deploy attaches the domains in `wrangler.jsonc` and Cloudflare
   creates their DNS records and certificates. If that step is refused for
   lack of permission, add Zone → DNS → Edit to the token and rerun the job.
2. **www redirect.** On the roaringsteel.com zone, add a Redirect Rule from
   the "Redirect from WWW to root" template (301, keep the query string). The
   redirect runs before the site, so `www` never reaches it.
3. **CI as a required check.** In `main`'s ruleset, require the `verify`
   status check to pass before merging.

## Prebuilt boards

Every board the Area Select screen offers can be built ahead of time from the
government's data (towns, jobs, terrain), so players needn't wait on those
servers. The board builder runs the game's own setup code under Node:

```sh
npm run build-boards                                     # every board (a few hours)
npm run build-boards -- --only Iowa --only "New England" # just these
npm run build-boards -- --reuse                          # reuse saved downloads where there are some
npm run build-boards -- --offline                        # saved downloads only, no requests
npm run build-boards -- --offline --accept-changes       # after changing how boards are built
```

It writes to `board-build/` (not committed): a gzipped file per board in
`boards/`, `manifest-v<version>.json` listing each board's current file,
`report.json` on the last run, and a copy of every download in `copies/`. A
board that fails its checks (a failed request, missing terrain, too big a
change since its last build) keeps its previous file; `--accept-changes` skips
the comparison with the last build, for the run after a deliberate change. See
`scripts/build-boards.mjs`.

The version is the board build version, `BOARD_BUILD_VERSION` in
`src/composables/setup/boardFile.js`. Raise it whenever a change makes boards
built before it wrong (the grid's cells or terrain costs, the town or jobs
data, or what a board file holds), then rebuild the boards. The game plays only
boards of its own version, and builds a board live when there is none, so a
release that changes the rules never plays an old file. Grids kept in players'
browsers are retired the same way.

The game fetches the boards from `VITE_BOARDS_URL`: our storage
(`https://boards.roaringsteel.com`, in `.env`) for the live and preview
sites, and `/boards` on the dev server (`.env.development`), which serves
this checkout's `board-build/`. To play the boards built in another
checkout, or to build every board live:

```sh
BOARDS_DIR=../roaring-steel-dev/board-build npm run dev  # another checkout's boards
open "http://localhost:5173/?liveboards"                 # every board built live
```

## Credits

The game's About dialog lists every credit; the list lives in `src/config/credits.js`.

- Map background: [Mapbox](https://www.mapbox.com/about/maps) map style, with satellite imagery © [Maxar](https://www.maxar.com/) and map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors
- Elevation: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Mapzen, on AWS Open Data). United States 3DEP (formerly NED) and global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey. Global ETOPO1 terrain data U.S. National Oceanic and Atmospheric Administration.
- Land cover: [Annual National Land Cover Database](https://www.mrlc.gov/data/project/annual-nlcd) (Annual NLCD), U.S. Geological Survey and the MRLC Consortium
- Rivers, lakes, sea and bays: [Natural Earth](https://www.naturalearthdata.com/). Made with Natural Earth. Free vector and raster map data @ naturalearthdata.com.
- Towns and industries: [U.S. Census Bureau](https://www.census.gov/data/developers.html) (American Community Survey, Quarterly Workforce Indicators, TIGERweb). This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau.
- Town locations: [U.S. Geological Survey](https://www.usgs.gov/tools/geographic-names-information-system-gnis) (Geographic Names Information System)
- Commodity icons: [game-icons.net](https://game-icons.net) (CC BY 3.0; authors in `src/assets/icons/commodities/CREDITS.md`)
- Typefaces: Eutemia I, Saddlebag and Steelplate Textura, from [1001 Fonts](https://www.1001fonts.com/)
- Interface icons: [Font Awesome](https://fontawesome.com/)
- Built with [Vue](https://vuejs.org/), [Pinia](https://pinia.vuejs.org/), [Leaflet](https://leafletjs.com/), [Turf.js](https://turfjs.org/) and [Bulma](https://bulma.io/)

## File Summary

public/data
- CSV files for generating commodities (industries)
- CSV files for generating towns
- GeoJSON files for generating towns

scripts (run by hand, never at game time; each file's header says when)
- `node scripts/build-national-shares.mjs`: fills in each industry's share of
  the country's jobs in game_industries.csv. Run it after adding an industry.
- `node scripts/build-water-data.mjs`: rebuilds water.json
- `node scripts/build-town-points.mjs`: rebuilds src/config/townPoints.json,
  where each town goes. Run it when the government redraws its metro areas.
- `npm run build-boards`: builds the prebuilt boards (see Prebuilt boards)

src/assets
- icons/towns
- icons/commodities: what towns produce, from [game-icons.net](https://game-icons.net)
  (CC BY 3.0; authors in its CREDITS.md)
- fonts
- images

src/components
- vue components

src/stores
- pinia stores

src/composables
- map/
  - functional logic for map components
- setup/
  - functional logic for setup components

src/config
- configuration files, usually associated with composable activities

src/views
- vue views

top-level tools/configs
- .env file
- package.json
- vite.config.js
- wrangler.jsonc: Cloudflare deploy settings (see Deploying)
- public/_headers: response headers for the deployed site
- .eslintrc.cjs
- .prettierrc.json
- jsconfig.json



