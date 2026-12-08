/**
 * Build One Board (scripts/boards/buildBoard.mjs)
 *
 * Sets up one board the way the game does when a player clicks Play Game
 * (see `handlePlayGameClick` in App.vue): its towns, then its grid, then the
 * towns track can't reach left off. It's the game's own setup code, run
 * under Node, so a prebuilt board is the board a browser would have built.
 *
 * Each board is built in a fresh, empty database and fresh stores, so what
 * the database holds afterwards is exactly that board's records: its
 * states' town sites and jobs data, and its grid. Those records are the
 * board file (see composables/setup/boardFile.js). Downloads shared between
 * boards (a state in several regions, overlapping terrain) come from the
 * network's copies rather than being fetched again (see network.mjs).
 *
 * @module scripts/boards/buildBoard
 */

import { IDBFactory } from 'fake-indexeddb'
import { openDB } from 'idb'
import { createPinia, setActivePinia } from 'pinia'
import { bbox } from '@turf/turf'
import { useTownsStore } from '@/stores/towns'
import { useGridStore } from '@/stores/grid'
import { useGameStore } from '@/stores/game'
import { cellSizeFor } from '@/composables/boardScale'
import { boardKey, boardStates } from '@/composables/setup/boards'
import { BOARD_BUILD_VERSION } from '@/composables/setup/boardFile'

/** The game's database, as database.js names it */
const DB_NAME = 'roaring-steel'

/**
 * Every record in the game's database: the caches by name, and the grids.
 * Opened at whatever version the setup left it, which is the game's.
 * @returns {Promise<{caches: Object, grids: Array<Object>}>} The records
 */
async function databaseRecords() {
  const db = await openDB(DB_NAME)
  try {
    const caches = {}
    const names = await db.getAllKeys('caches')
    for (const name of names) caches[name] = await db.get('caches', name)
    return { caches, grids: await db.getAll('grids') }
  } finally {
    db.close()
  }
}

/**
 * The board's counts, for the build's checks and the manifest: how many
 * towns end up on it and how many industries they make, its grid's cells,
 * how it was cut, and each state's town sites.
 * @param {Object} built - What the setup produced
 * @returns {Object} The counts
 */
function boardStats({ towns, grid, caches, states, bounds, cellSize }) {
  const industries = new Set(towns.flatMap((town) => town.industries.map(({ name }) => name)))
  const sites = Object.fromEntries(
    states.map((state) => [state, caches[`townSites_${state}`]?.sites?.length ?? 0])
  )
  return {
    towns: towns.length,
    industries: industries.size,
    cells: grid.count,
    rows: grid.rows,
    cols: grid.cols,
    cellSize,
    bounds,
    sites
  }
}

/**
 * Builds a board.
 * @param {Object} board - The board's outline (see boards.js)
 * @returns {Promise<{file: Object, stats: Object, lostCells: Object}|{error: string}>}
 *   The board file's contents, the board's counts, and the cells its grid
 *   lost to failed downloads (see `lostCells` in stores/grid.js); or why it
 *   couldn't be built, as the game would tell a player
 */
export async function buildBoard(board) {
  // A fresh database and fresh stores, so nothing carries over from the
  // board before
  globalThis.indexedDB = new IDBFactory()
  setActivePinia(createPinia())
  const townsStore = useTownsStore()
  const gridStore = useGridStore()
  useGameStore().setRegion(board)

  const states = boardStates(board)
  await townsStore.setupTowns(states, board)
  if (townsStore.error) return { error: townsStore.error }

  const key = boardKey(board)
  const bounds = bbox(board)
  const cellSize = cellSizeFor(bounds)
  const built = await gridStore.generateGrid(key, bounds, cellSize, townsStore.dataWindow.middle)
  if (!built) return { error: gridStore.error ?? 'The grid could not be built' }

  // As the game does next, for the counts: the towns that end up on the board
  await townsStore.dropUnreachableTowns()

  const { caches, grids } = await databaseRecords()
  const gridRecord = grids.find((record) => record.state === key)
  if (!gridRecord) return { error: 'The grid was built but not kept' }

  // Nothing in the file says when it was built (the manifest does), so the
  // same data always makes the same file, under the same name
  const file = {
    buildVersion: BOARD_BUILD_VERSION,
    board: { key, name: board.properties.NAME, states },
    dataWindow: townsStore.dataWindow,
    caches,
    grid: gridRecord
  }
  const stats = boardStats({
    towns: townsStore.towns,
    grid: gridRecord.grid,
    caches,
    states,
    bounds,
    cellSize
  })
  return { file, stats, lostCells: { ...gridStore.lostCells } }
}
