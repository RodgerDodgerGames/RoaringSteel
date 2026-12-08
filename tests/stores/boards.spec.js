/**
 * Boards Store Tests (stores/boards.js)
 *
 * A prebuilt board is put into the browser's database for a new game when
 * the manifest of this code's version lists it and its file is right, and
 * nothing is written otherwise, leaving the board to be built live. A saved
 * game's board file is fetched whatever its version.
 */

import { afterEach, describe, it, expect, vi } from 'vitest'
import { useBoardsStore } from '@/stores/boards'
import { getGrid, readCache } from '@/composables/database'
import { BOARD_BUILD_VERSION } from '@/composables/setup/boardFile'
import { cellsOf } from '../utils/testGrid'
import {
  boardFile,
  FILE,
  FILE_GRID,
  FILE_WINDOW,
  KEY,
  manifest,
  serveBoards
} from '../utils/testBoardFile'

/** Rhode Island's board, as Area Select offers it */
const BOARD = { type: 'Feature', properties: { NAME: 'Rhode Island', STATES: [KEY] } }

/** The board file's grid, as the database keeps it once put there */
const keptGrid = () => getGrid(KEY, 10000, 2022)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('installPrebuilt', () => {
  it("puts the board's town data, jobs data and grid into the database", async () => {
    serveBoards()

    const prebuilt = await useBoardsStore().installPrebuilt(BOARD)

    expect(prebuilt.file).toBe(FILE)
    expect(prebuilt.grid.landCoverYear).toBe(2022)
    expect((await readCache('townSites_44')).dataWindow).toEqual(FILE_WINDOW)
    expect(await readCache('industryJobs_44')).toEqual(boardFile().caches.industryJobs_44)
    const kept = await keptGrid()
    expect(cellsOf(kept.grid)).toEqual(cellsOf(FILE_GRID))
    expect(kept.buildVersion).toBe(BOARD_BUILD_VERSION)
    // So a saved game knows which file its board came from
    expect(kept.board).toBe(FILE)
    expect(useBoardsStore().isDownloading).toBe(false)
  })

  it('leaves the board to be built live when the manifest cannot be had', async () => {
    serveBoards({ manifest: null })

    expect(await useBoardsStore().installPrebuilt(BOARD)).toBeNull()
    expect(await keptGrid()).toBeUndefined()
  })

  it('leaves a board the manifest has no file for to be built live', async () => {
    const fetch = serveBoards({ manifest: { ...manifest(), boards: {} } })

    expect(await useBoardsStore().installPrebuilt(BOARD)).toBeNull()
    // Only the manifest was asked for
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('writes nothing from a file of another build version', async () => {
    serveBoards({ file: boardFile({ buildVersion: BOARD_BUILD_VERSION - 1 }) })

    expect(await useBoardsStore().installPrebuilt(BOARD)).toBeNull()
    expect(await readCache('townSites_44')).toBeUndefined()
    expect(await keptGrid()).toBeUndefined()
  })

  it('writes nothing from a file of another board', async () => {
    serveBoards({ file: boardFile({ board: { key: '19' } }) })

    expect(await useBoardsStore().installPrebuilt(BOARD)).toBeNull()
    expect(await readCache('townSites_44')).toBeUndefined()
  })

  it('leaves the board to be built live when the file cannot be had', async () => {
    serveBoards({ file: null })

    expect(await useBoardsStore().installPrebuilt(BOARD)).toBeNull()
    expect(useBoardsStore().isDownloading).toBe(false)
  })
})

describe('savedBoardGrid', () => {
  it("fetches a saved game's board file of an older version", async () => {
    serveBoards({ file: boardFile({ buildVersion: BOARD_BUILD_VERSION - 1 }) })

    const record = await useBoardsStore().savedBoardGrid(FILE, KEY)

    expect(cellsOf(record.grid)).toEqual(cellsOf(FILE_GRID))
    expect(record.board).toBe(FILE)
  })

  it('gives null for a file that is gone or of another board', async () => {
    serveBoards({ file: null })
    expect(await useBoardsStore().savedBoardGrid(FILE, KEY)).toBeNull()

    serveBoards()
    expect(await useBoardsStore().savedBoardGrid(FILE, '19')).toBeNull()
  })
})
