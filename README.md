# Roaring Steel

A pick-up-and-deliver railroad game played on real maps of the US. Lay track
across real terrain, carry goods between real towns, and race your rivals to
build the richest railroad.

The towns and what they make come from the latest government data: each
metro area's population from the Census Bureau's American Community Survey,
and its jobs by industry from the Census Bureau's Quarterly Workforce
Indicators. The terrain comes from U.S. Geological Survey elevation and land
cover, so mountains, forests, wetlands and cities cost what they should to
build through. Play with friends on one device, taking turns, or against
computer players.

**Roaring Steel is in Beta.** Things will change, and a game saved in one
version may not load in the next.

## Play

In your browser at https://roaringsteel.com. There's nothing to install.

## Feedback

Found a bug, or have an idea? Use **Send feedback** in the game, in the Game
menu or on the Beta notice. Your report is posted as an issue at
https://github.com/RodgerDodgerGames/RoaringSteel/issues, where you can also
open one yourself.

## Privacy

Roaring Steel has no accounts and collects nothing about you. Your saved games
and settings stay in your own browser.

To help balance the game, it sends a few anonymous facts about each game to
roaringsteel.com: the board, how many people and computer players played, the
game settings, whether a person or a computer player won, how many rounds and
minutes it took, and, when a board can't be set up, which data source failed.
Nothing kept could tell who you are: no names, no saved games, no IP address,
and no time of day, only the date (see [Game stats](#game-stats)).

When something goes wrong, the game sends an error report to
[Sentry](https://sentry.io/), a service for tracking down bugs: the error,
where in the game's code it happened, your browser, and the clicks just
before it. Reports carry no names and no saved games, and Sentry is set not to
store IP addresses. The public site also counts visits with Cloudflare Web
Analytics, which sets no cookies and doesn't follow you from one visit to the
next.

Feedback you send is posted publicly, as an issue on the game's GitHub page:
your message, your email if you give one, the game's version, your browser and
the board. A game you attach to a bug report is kept privately, for the
developer only. Before sending, the form runs Cloudflare Turnstile, a check
that you're a person. Your IP address is used only to limit how many reports
can be sent in an hour, and isn't kept (see [Player reports](#player-reports)).

To set up a board, the game downloads public data from the Census Bureau and
the U.S. Geological Survey, prebuilt boards from boards.roaringsteel.com, and
the map's pictures from Mapbox. Like any website, those servers see your
browser's IP address when it asks them for something.

## Development

The game is built with [Vite](https://vitejs.dev/), [Vue](https://vuejs.org/)
and [Pinia](https://pinia.vuejs.org/), with [Leaflet](https://leafletjs.com/)
for the map and [Bulma](https://bulma.io/) for styles.

```sh
git clone https://github.com/RodgerDodgerGames/RoaringSteel.git
cd RoaringSteel
npm ci
npm run dev        # dev server at localhost:5173
npm run test:run   # test suite
npm run lint       # lint
npm run build      # production build
```

See [docs/codebase_analysis.md](docs/codebase_analysis.md) for a technical
analysis of the codebase (dated December 2025).

## Deploying

The site is static files served by Cloudflare (Workers static assets), plus a
small Worker (`worker/`) for the [game stats](#game-stats) and
[player reports](#player-reports). GitHub Actions
(`.github/workflows/ci.yml`) lints, tests and builds every push to `dev` and
`main`, then deploys that same build and sets up the stats database:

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
   "Edit Cloudflare Workers" template, add Account → D1 → Edit to it (for the
   game stats' database), and limit it to this account and the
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
4. **Error reports.** The game reports to the `roaring-steel` project in the
   `roaring-steel` Sentry organization; its DSN, which isn't a secret, is in
   `src/config/monitoring.js`. In the organization's Security & Privacy
   settings, turn on "Prevent Storing of IP Addresses". Then create an
   organization auth token (Settings → Auth Tokens) and store it, so each
   deploy uploads its source maps and reports show the original code:

   ```sh
   gh secret set SENTRY_AUTH_TOKEN
   ```

   Until the secret is set, deploys still go out, with minified stack traces.
   The preview site's reports are filed under the `preview` environment, apart
   from the public site's (`production`).
5. **Visitor counts.** roaringsteel.com is added in Cloudflare's Web
   Analytics, with the JS snippet; the token from its snippet, which isn't a
   secret either, is in `src/config/monitoring.js`. The game loads the snippet
   on the public site only, so the preview's visits aren't counted.
6. **Player reports.** A Turnstile widget, two secrets and a webhook; see
   [Setting up player reports](#setting-up-player-reports).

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

### Refreshing the boards

A GitHub Action (`.github/workflows/refresh-boards.yml`) keeps the published
boards up to date. On the 3rd of every month it looks up the newest data (each
state's newest full year of QWI jobs data, the newest ACS 5-year release, and
the Annual NLCD years) and rebuilds the boards only if there is newer data than they
were built from, or some board isn't built yet:

```sh
npm run build-boards -- --check   # the same check, locally; writes board-build/check.json
```

A rebuild reuses the downloads saved by earlier runs and fetches only what's
new. A board whose data hasn't changed comes out the same file, so only the
boards that changed are published. The Action opens an issue saying what
changed and why, or which boards failed their checks (each keeps its previous
file). A run that changes nothing opens no issue. The data the boards came from is
recorded in the manifest once every board has been rebuilt and passed.

It builds for each board build version the code is at: `dev`'s (the preview)
and `main`'s (the live site), once if they're the same. It also runs when a push
changes `src/composables/setup/boardFile.js`, so raising the version on `dev`
builds that version's boards before the release reaches the live site. Until
they're built, the site builds boards live.

A refresh too long for one six-hour job (the first, which downloads
everything) stops starting boards after four hours, publishes what it built,
and starts the next part itself.

Where things are kept, in Cloudflare R2:

| Bucket | Holds | Public |
|---|---|---|
| `roaring-steel-boards` | board files (gzipped, cached forever) and `manifest-v<version>.json` (never cached) | yes, at https://boards.roaringsteel.com |
| `roaring-steel-board-copies` | `board-build/copies/`, the saved downloads | no |

By hand:

```sh
gh workflow run refresh-boards.yml                               # check main and dev now
gh workflow run refresh-boards.yml -f ref=dev -f force=true      # rebuild dev's boards even with no new data
gh workflow run refresh-boards.yml -f ref=dev -f force=true -f accept_changes=true  # after a deliberate change
gh run watch                                                     # follow the run
```

GitHub pauses scheduled workflows in a repository with no commits for 60
days, and emails the owner. To turn it back on:
`gh workflow enable refresh-boards.yml`.

## Game stats

The game sends a few anonymous facts about each game (see
[Privacy](#privacy)) to the site's Worker, which keeps them in a Cloudflare D1
database to help balance the game. What is sent, and when, is described at the
top of `src/composables/gameStats.js`; what the Worker accepts, in
`worker/stats.js`; and the table, in `worker/migrations/`.

To read them (`npx wrangler login` the first time):

```sh
npm run stats               # roaringsteel.com
npm run stats -- --preview  # dev.roaringsteel.com
```

It prints tables by month, board, winner, players, game settings, setup
failures and game version. For anything else, ask the database directly:

```sh
npx wrangler d1 execute STATS --remote --env="" \
  --command "SELECT * FROM events ORDER BY id DESC LIMIT 20"
```

Each site has its own database: `roaring-steel-stats` and
`roaring-steel-preview-stats`. The first deploy creates it, by the name in
`wrangler.jsonc`, and sets up its table from `worker/migrations/`. After
that, CI applies any new file there before each deploy, so the Worker never
goes live ahead of the table it writes to. To change the table, add a new
numbered file (`npx wrangler d1 migrations create STATS <what-it-does>`);
never edit one that has been applied.

The dev server (`npm run dev`) sends nothing. To try the stats locally, with a
database of their own:

```sh
npm run build
npx wrangler d1 migrations apply STATS --local --env=""
npx wrangler dev --env=""   # play at localhost:8787
npm run stats -- --local
```

On Cloudflare's free plan, D1 allows 100,000 rows written and 5 million read a
day, and Workers 100,000 requests a day (static files don't count). Each event
is one request and one row, and a game sends one or two.

## Player reports

The game's feedback form (**Send feedback**, in the Game menu and on the Beta
notice) files each report as an issue in this repo, through the site's Worker
(`worker/reports.js`). Each is labeled `player report`, plus `bug` or
`enhancement` by the kind the player picked; those sent from the preview site
are also labeled `preview`. The game fills in its version, the browser and the
board. Whatever the player typed goes into the issue as plain text, so it
can't mention anyone, link anywhere or show a picture.

The form tells players their report is public, email included. Issues are
filed under the account whose token the Worker uses.

### Saved games

A bug report may carry the player's game. An issue can't hold a file, so the
Worker keeps it, gzipped, in a private R2 bucket, `roaring-steel-report-games`,
named after the issue's number. To download one (`npx wrangler login` the
first time):

```sh
npm run report-game 312   # writes report-312.json here; open it with Load Game
```

Deleting an issue deletes its saved game: GitHub tells the Worker through a
webhook (`worker/reportHook.js`). Closing an issue keeps it. Nothing is
deleted for its age. If a notice ever fails (the webhook's settings list each
delivery, and can send one again), delete the file by hand:

```sh
npx wrangler r2 object delete roaring-steel-report-games/312.json.gz --remote
```

### Limits

- Cloudflare Turnstile must pass before a report is taken.
- Five reports an hour from any one sender. Senders are told apart by IP
  address, kept only as a keyed hash, and only for the hour.
- 50 issues a day (UTC) per site. Reports past that are kept unfiled, without
  their saved games, and the first one past it files a single "Daily report
  limit reached" issue. To read them:

  ```sh
  npm run report-game -- --held             # roaringsteel.com
  npm run report-game -- --held --preview   # dev.roaringsteel.com
  ```

The counts and held reports are in each site's reports database
(`roaring-steel-reports`, `roaring-steel-preview-reports`), set up like the
stats database from `worker/report-migrations/`. Both sites share the bucket,
since both file into this repo. On the free plan, R2 keeps 10 GB, about 7,000
saved games, at no charge.

### Setting up player reports

Done once, by the repository owner. Until the secrets are set, the form says
reports can't be sent from the site yet.

1. **Turnstile widget.** In the Cloudflare dashboard, add a Turnstile widget
   for `roaringsteel.com` and `dev.roaringsteel.com`, in Managed mode. Its
   site key, which isn't a secret, goes in `src/config/reports.js`. Store its
   secret key for both sites:

   ```sh
   npx wrangler secret put TURNSTILE_SECRET --env=""
   npx wrangler secret put TURNSTILE_SECRET --env preview
   ```

2. **GitHub token.** Create a fine-grained personal access token for this
   repo only, with Issues: Read and write and nothing else, and store it:

   ```sh
   npx wrangler secret put GITHUB_TOKEN --env=""
   npx wrangler secret put GITHUB_TOKEN --env preview
   ```

   When it expires, reports fail until a new one is stored the same way.

3. **Webhook.** Make up a secret, store it, and point a webhook for issue
   events at each site, signed with it:

   ```sh
   secret=$(openssl rand -hex 32)
   echo "$secret" | npx wrangler secret put GITHUB_WEBHOOK_SECRET --env=""
   echo "$secret" | npx wrangler secret put GITHUB_WEBHOOK_SECRET --env preview
   for site in roaringsteel.com dev.roaringsteel.com; do
     gh api repos/RodgerDodgerGames/RoaringSteel/hooks \
       -f name=web -f "config[url]=https://$site/api/github" \
       -f "config[content_type]=json" -f "config[secret]=$secret" \
       -f "events[]=issues"
   done
   ```

   Until `main` has the reports code, the public site's webhook answers 404,
   which is harmless: the preview's deletes the saved game.

The first deploy with the reports code creates the databases and the bucket,
by their names in `wrangler.jsonc`, and sets up the tables.

To try the form locally, Turnstile's always-passing test widget is used on
localhost; give the Worker the matching test secret, and a GitHub token if
you want issues filed for real (leave it out and reports answer 503):

```sh
printf 'TURNSTILE_SECRET=1x0000000000000000000000000000000AA\n' > .dev.vars
npm run build
npx wrangler d1 migrations apply REPORTS --local --env=""
npx wrangler dev --env=""   # at localhost:8787
```

`.dev.vars` is not committed (see `.gitignore`).

## Credits and licenses

Roaring Steel's code is under the MIT License (see `LICENSE`). What it's built
on keeps its own terms:

- The Census Bureau's and the U.S. Geological Survey's data are public domain,
  as are Natural Earth's.
- The map background is used under Mapbox's terms; its map data is
  OpenStreetMap's, under the Open Database License.
- The commodity icons are under CC BY 3.0, and Font Awesome's icons under
  CC BY 4.0.
- The typefaces, from Google Fonts, are under the SIL Open Font License.
- The welcome screen's film, Edison's "Freight train" (1898), is public
  domain.

This product uses the Census Bureau Data API but is not endorsed or certified
by the Census Bureau.

The game's About dialog lists every credit; the list lives in `src/config/credits.js`.

- Map background: [Mapbox](https://www.mapbox.com/about/maps) map style, with satellite imagery © [Maxar](https://www.maxar.com/) and map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors
- Elevation: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Mapzen, on AWS Open Data). United States 3DEP (formerly NED) and global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey. Global ETOPO1 terrain data U.S. National Oceanic and Atmospheric Administration.
- Land cover: [Annual National Land Cover Database](https://www.mrlc.gov/data/project/annual-nlcd) (Annual NLCD), U.S. Geological Survey and the MRLC Consortium
- Rivers, lakes, sea and bays: [Natural Earth](https://www.naturalearthdata.com/). Made with Natural Earth. Free vector and raster map data @ naturalearthdata.com.
- Towns and industries: [U.S. Census Bureau](https://www.census.gov/data/developers.html) (American Community Survey, Quarterly Workforce Indicators, TIGERweb)
- Town locations: [U.S. Geological Survey](https://www.usgs.gov/tools/geographic-names-information-system-gnis) (Geographic Names Information System)
- Commodity icons: [game-icons.net](https://game-icons.net) (CC BY 3.0; authors in `src/assets/icons/commodities/CREDITS.md`)
- Typefaces: Rye, Oswald, Averia Serif Libre, Barlow Semi Condensed and Libre Baskerville, from [Google Fonts](https://fonts.google.com/) (served from the site, through [Fontsource](https://fontsource.org/))
- Interface icons: [Font Awesome](https://fontawesome.com/)
- Welcome screen film: "Freight train" (Edison, 1898), from the [Library of Congress](https://www.loc.gov/item/00694211/)
- Built with [Vue](https://vuejs.org/), [Pinia](https://pinia.vuejs.org/), [Leaflet](https://leafletjs.com/), [Turf.js](https://turfjs.org/) and [Bulma](https://bulma.io/)

### Welcome film

The welcome screen plays 20 seconds (0:15 to 0:35) of "Freight train",
downloaded from the Internet Archive's copy of the Library of Congress film
(https://archive.org/details/loc-film-00694211-freight-train). It's cut at the
film's full 1440×1080, without sound, in grayscale (the film is black and
white), with a little grain removed so it compresses well, and with
`+faststart` so it plays before it has finished downloading. To recut it,
change `-ss` and `-to` (start and end, in seconds) and run, from the repo:

```sh
ffmpeg -ss 15 -to 35 -i freight-train.mp4 -an \
  -vf "hue=s=0,hqdn3d=2:2:6:6,format=yuv420p" \
  -c:v libx264 -preset veryslow -crf 34 -tune film -profile:v high \
  -movflags +faststart src/assets/video/freight-train.mp4
ffmpeg -i src/assets/video/freight-train.mp4 -frames:v 1 -q:v 5 \
  src/assets/video/freight-train-poster.jpg
```

A higher `-crf` makes a smaller, blurrier file. At 34 the 20 seconds come to
3.3 MB; the whole pass of the train (0:15 to 1:02) comes to 8.1 MB.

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
- `npm run stats`: prints the anonymous game stats (see Game stats)
- `npm run report-game`: downloads a player report's saved game, or lists
  held reports (see Player reports)

src/assets
- icons/towns
- icons/commodities: what towns produce, from [game-icons.net](https://game-icons.net)
  (CC BY 3.0; authors in its CREDITS.md)
- fonts
- images
- video: the welcome screen's film and its poster (see Welcome film)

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

worker
- the site's Worker: the game stats endpoint, the player reports endpoint and
  its webhook, and their databases' migrations (see Game stats, Player
  reports)

top-level tools/configs
- .env file
- package.json
- vite.config.js
- wrangler.jsonc: Cloudflare deploy settings (see Deploying)
- public/_headers: response headers for the deployed site
- .eslintrc.cjs
- .prettierrc.json
- jsconfig.json



