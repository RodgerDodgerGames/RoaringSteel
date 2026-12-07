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
 *   the gaps between requests (see scripts/boards/network.mjs)
 * - `--accept-changes`: don't compare each board with its previous build.
 *   For the run after a deliberate change to how boards are built (towns
 *   spaced further apart, say), which moves the counts on purpose and would
 *   otherwise fail every board (see scripts/boards/checks.mjs).
 * - `--out <folder>`: where to write (default board-build/)
 *
 * How it runs the game's code: it starts Vite, without a web server, and
 * loads the builder through it, so the game's modules load just as they do
 * for the site (its "@/" imports, its .env key for the Census Bureau). Two
 * things a browser would provide are stood in for: `fetch` (scripts/boards/
 * network.mjs), and IndexedDB (fake-indexeddb, kept in memory). One module
 * is swapped: the one that decodes images with the browser's canvas, for
 * scripts/boards/imagePixels.mjs.
 *
 * A full run asks the servers for a lot, so it is paced, and takes a few
 * hours. Its downloads are saved in board-build/copies/.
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
    out: { type: 'string', default: 'board-build' }
  }
})

const pauseSeconds = Number(values.pause)
if (!(pauseSeconds >= 0)) {
  console.error(`--pause takes a number of seconds, not "${values.pause}"`)
  process.exit(2)
}

const outDir = resolve(root, values.out)
const publicDir = join(root, 'public')
const mode = values.offline ? 'offline' : values.reuse ? 'reuse' : 'live'

// Every request the game's code makes goes through the builder's network
const network = createNetwork({ publicDir, copiesDir: join(outDir, 'copies'), mode })
globalThis.fetch = network.fetch

/** The game's image decoder, and the builder's stand-in for it */
const BROWSER_IMAGE_PIXELS = join(root, 'src/composables/setup/imagePixels.js')
const NODE_IMAGE_PIXELS = join(root, 'scripts/boards/imagePixels.mjs')

const vite = await createServer({
  root,
  appType: 'custom',
  logLevel: 'warn',
  server: { middlewareMode: true, hmr: false, ws: false },
  plugins: [
    {
      name: 'board-builder-image-pixels',
      enforce: 'pre',
      // Wherever the game imports its image decoder from, it gets this one
      async resolveId(source, importer, options) {
        if (!source.includes('imagePixels')) return null
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
        return resolved?.id === BROWSER_IMAGE_PIXELS ? NODE_IMAGE_PIXELS : null
      }
    }
  ]
})

let passed
try {
  const { buildBoards } = await vite.ssrLoadModule('/scripts/boards/main.mjs')
  console.log(`Building boards (${mode}) into ${outDir}`)
  passed = await buildBoards({
    outDir,
    publicDir,
    only: values.only,
    pauseMs: pauseSeconds * 1000,
    acceptChanges: values['accept-changes'],
    takeOutcomes: network.takeOutcomes
  })
} finally {
  await vite.close()
}
process.exit(passed ? 0 : 1)
