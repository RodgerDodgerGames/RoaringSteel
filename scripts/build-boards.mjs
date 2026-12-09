/**
 * Build Boards (scripts/build-boards.mjs)
 *
 * Prebuilds the boards the Area Select screen offers, from the government's
 * data, so a player can start a game without waiting on those servers (see
 * composables/setup/boardFile.js for what a board file holds, and
 * scripts/boards/main.mjs for what the run writes).
 *
 *   npm run build-boards                          # every board
 *   npm run build-boards -- --only Iowa --only "New England"
 *   npm run build-boards -- --reuse               # use saved downloads where there are some
 *   npm run build-boards -- --offline             # saved downloads only, no requests
 *   npm run build-boards -- --offline --accept-changes  # after changing how boards are built
 *   npm run build-boards -- --check               # is there newer data? (see check.json)
 *
 * Options:
 * - `--only <name or key>`: build just this board (by name, or by key such
 *   as "19" or "states:09,23,25"); may be given more than once
 * - `--reuse`: use a saved copy of a download where there is one, fetching
 *   only the rest (for trying the builder out without asking the servers
 *   again)
 * - `--offline`: use saved copies only; a download with none fails its board
 *   (for rebuilding every board after a change to how boards are built)
 * - `--pause <seconds>`: the pause between boards (default 20), on top of
 *   the network's patience with each server (see scripts/boards/network.mjs)
 * - `--accept-changes`: don't compare each board with its previous build.
 *   For the run after a deliberate change to how boards are built (towns
 *   spaced further apart, say), which moves the counts on purpose and would
 *   otherwise fail every board (see scripts/boards/checks.mjs).
 * - `--out <folder>`: where to write (default board-build/)
 * - `--check`: build nothing; look up the newest data and say whether the
 *   boards need rebuilding, in check.json (see `checkBoards` in
 *   scripts/boards/main.mjs). For the monthly refresh.
 * - `--stop-after <minutes>`: stop starting boards after this long, listing
 *   those left in the report. For the monthly refresh, which GitHub stops
 *   after six hours.
 * - `--since <ISO time>`: carry on a refresh begun then, skipping the boards
 *   rebuilt since (see scripts/boards/main.mjs)
 *
 * How it runs the game's code: it starts Vite, without a web server, and
 * loads the builder through it, so the game's modules load just as they do
 * for the site (its "@/" imports, its .env key for the Census Bureau). Two
 * things a browser would provide are stood in for: `fetch` (scripts/boards/
 * network.mjs), and IndexedDB (fake-indexeddb, kept in memory). Two modules
 * are swapped: the one that decodes images with the browser's canvas, for
 * scripts/boards/imagePixels.mjs, and the game's request helpers, whose
 * time limits and tries again the network takes over, for
 * scripts/boards/requests.mjs.
 *
 * A full run asks the servers for a lot, so it is patient with them (see
 * network.mjs), and takes a few hours. Its downloads are saved in
 * board-build/copies/.
 */

import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import 'fake-indexeddb/auto'
import { createServer } from 'vite'
import { createNetwork } from './boards/network.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

const { values } = parseArgs({
  options: {
    only: { type: 'string', multiple: true, default: [] },
    reuse: { type: 'boolean', default: false },
    offline: { type: 'boolean', default: false },
    pause: { type: 'string', default: '20' },
    'accept-changes': { type: 'boolean', default: false },
    out: { type: 'string', default: 'board-build' },
    check: { type: 'boolean', default: false },
    'stop-after': { type: 'string' },
    since: { type: 'string' }
  }
})

const pauseSeconds = Number(values.pause)
if (!(pauseSeconds >= 0)) {
  console.error(`--pause takes a number of seconds, not "${values.pause}"`)
  process.exit(2)
}

const stopAfterMinutes =
  values['stop-after'] === undefined ? Infinity : Number(values['stop-after'])
if (!(stopAfterMinutes > 0)) {
  console.error(`--stop-after takes a number of minutes, not "${values['stop-after']}"`)
  process.exit(2)
}
if (values.since !== undefined && Number.isNaN(Date.parse(values.since))) {
  console.error(`--since takes a time such as 2026-12-01T09:00:00.000Z, not "${values.since}"`)
  process.exit(2)
}
// A check builds nothing, so the options for building would be quietly
// ignored; and it must ask the servers, whatever --offline says
const buildingOptions = ['only', 'reuse', 'offline', 'accept-changes', 'stop-after', 'since']
const misplaced = buildingOptions.filter((name) => {
  const value = values[name]
  return Array.isArray(value) ? value.length > 0 : value !== undefined && value !== false
})
if (values.check && misplaced.length > 0) {
  console.error(`--check builds nothing, so it takes none of: --${misplaced.join(', --')}`)
  process.exit(2)
}
// Kept as the manifest writes times, so the two compare as text
const since = values.since === undefined ? null : new Date(values.since).toISOString()

const outDir = resolve(root, values.out)
const publicDir = join(root, 'public')
// A check asks only what's newest, which needs no kept copy (see
// `asksWhatsNewest` in network.mjs), so it runs live
const mode = values.offline ? 'offline' : values.reuse ? 'reuse' : 'live'

// Every request the game's code makes goes through the builder's network
const network = createNetwork({ publicDir, copiesDir: join(outDir, 'copies'), mode })
globalThis.fetch = network.fetch

/**
 * The game's modules the builder puts its own in place of: the image
 * decoder, which needs a browser, and the request helpers, whose time
 * limits and tries again the builder leaves to its network (see
 * requests.mjs).
 */
const STAND_INS = new Map([
  [
    join(root, 'src/composables/setup/imagePixels.js'),
    join(root, 'scripts/boards/imagePixels.mjs')
  ],
  [join(root, 'src/composables/utils.js'), join(root, 'scripts/boards/requests.mjs')]
])

const vite = await createServer({
  root,
  appType: 'custom',
  logLevel: 'warn',
  server: { middlewareMode: true, hmr: false, ws: false },
  plugins: [
    {
      name: 'board-builder-stand-ins',
      enforce: 'pre',
      // Wherever the game imports one of those modules from, it gets the
      // builder's, except the stand-in itself, which passes the rest of the
      // game's on
      async resolveId(source, importer, options) {
        if (!/imagePixels|utils/.test(source)) return null
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
        const standIn = STAND_INS.get(resolved?.id)
        return standIn && standIn !== importer ? standIn : null
      }
    }
  ]
})

// Exit codes: 0 when every board passed (or the check ran), 1 when some
// failed their checks, and 3 when the run itself broke (a lookup in the
// check, or anything the builder didn't expect), so the monthly refresh can
// tell a broken run from failed boards, which it reports
let exitCode
try {
  const { buildBoards, checkBoards, SECOND_PASS_PAUSE_MS } = await vite.ssrLoadModule(
    '/scripts/boards/main.mjs'
  )
  if (values.check) {
    await checkBoards({ outDir, publicDir })
    exitCode = 0
  } else {
    console.log(`Building boards (${mode}) into ${outDir}`)
    const passed = await buildBoards({
      outDir,
      publicDir,
      only: values.only,
      pauseMs: pauseSeconds * 1000,
      acceptChanges: values['accept-changes'],
      takeOutcomes: network.takeOutcomes,
      since,
      stopAfterMs: stopAfterMinutes * 60 * 1000,
      // Offline, a board can't fail for a server's bad moment, so there's
      // nothing to wait out
      secondPassPauseMs: mode === 'offline' ? null : SECOND_PASS_PAUSE_MS
    })
    exitCode = passed ? 0 : 1
  }
} catch (e) {
  console.error('The run broke:', e)
  exitCode = 3
} finally {
  await vite.close()
}
process.exit(exitCode)
