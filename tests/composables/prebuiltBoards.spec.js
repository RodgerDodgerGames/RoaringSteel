/**
 * Prebuilt Boards Tests (prebuiltBoards.js)
 *
 * Finding a board in the manifest of this code's build version, fetching
 * its file, and telling a file that's right for the use from one that
 * isn't.
 */

import { afterEach, describe, it, expect, vi } from 'vitest'
import {
  boardEntry,
  boardFileProblem,
  boardsFileUrl,
  fetchBoardFile,
  fetchManifest,
  isLiveBoardsOn
} from '@/composables/setup/prebuiltBoards'
import { BOARD_BUILD_VERSION } from '@/composables/setup/boardFile'
import { cellsOf } from '../utils/testGrid'
import { boardFile, FILE, FILE_GRID, KEY, manifest, serveBoards } from '../utils/testBoardFile'

/** The address the tests serve the boards from */
const BASE = 'https://boards.example.com'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('isLiveBoardsOn', () => {
  it('builds live only when the address asks for it', () => {
    expect(isLiveBoardsOn('?liveboards')).toBe(true)
    expect(isLiveBoardsOn('?debug&liveboards')).toBe(true)
    expect(isLiveBoardsOn('?debug')).toBe(false)
    expect(isLiveBoardsOn('')).toBe(false)
  })
})

describe('boardsFileUrl', () => {
  it('puts a path under the address, with or without its last slash', () => {
    expect(boardsFileUrl(BASE, FILE)).toBe(`${BASE}/${FILE}`)
    expect(boardsFileUrl(`${BASE}/`, FILE)).toBe(`${BASE}/${FILE}`)
    expect(boardsFileUrl('/boards', 'manifest-v2.json')).toBe('/boards/manifest-v2.json')
  })
})

describe('fetchManifest', () => {
  it("fetches this code's version's manifest, afresh", async () => {
    const fetch = serveBoards()

    expect(await fetchManifest(BASE)).toEqual(manifest())

    const [url, options] = fetch.mock.calls[0]
    expect(url).toBe(`${BASE}/manifest-v${BOARD_BUILD_VERSION}.json`)
    expect(options.cache).toBe('no-cache')
  })

  it('fails when there is no manifest for the version', async () => {
    serveBoards({ manifest: null })

    await expect(fetchManifest(BASE)).rejects.toThrow(/404/)
  })
})

describe('boardEntry', () => {
  it("gives the board's entry when the manifest lists a file for it", () => {
    expect(boardEntry(manifest(), KEY).file).toBe(FILE)
  })

  it('gives null for a board without a file, or no manifest', () => {
    expect(boardEntry(manifest(), '19')).toBeNull()
    expect(boardEntry({ boards: { [KEY]: { name: 'Rhode Island' } } }, KEY)).toBeNull()
    expect(boardEntry(null, KEY)).toBeNull()
  })
})

describe('fetchBoardFile', () => {
  it('reads the file back with its grid as typed arrays', async () => {
    serveBoards()

    const contents = await fetchBoardFile(FILE, BASE)

    expect(contents.board.key).toBe(KEY)
    expect(contents.grid.grid.elevation).toBeInstanceOf(Float32Array)
    expect(cellsOf(contents.grid.grid)).toEqual(cellsOf(FILE_GRID))
  })

  it('fails when the file is not there', async () => {
    serveBoards({ file: null })

    await expect(fetchBoardFile(FILE, BASE)).rejects.toThrow(/404/)
  })
})

describe('boardFileProblem', () => {
  const wanted = { key: KEY, buildVersion: BOARD_BUILD_VERSION }

  it('finds nothing wrong with the right board of the right version', () => {
    expect(boardFileProblem(boardFile(), wanted)).toBeNull()
  })

  it('refuses another board', () => {
    expect(boardFileProblem(boardFile(), { ...wanted, key: '19' })).toMatch(/not 19/)
  })

  it('refuses another version for a new game, and takes any for a save', () => {
    const older = boardFile({ buildVersion: BOARD_BUILD_VERSION - 1 })

    expect(boardFileProblem(older, wanted)).toMatch(/build version/)
    expect(boardFileProblem(older, { key: KEY })).toBeNull()
  })

  it('refuses a file without its data or grid', () => {
    expect(boardFileProblem(boardFile({ caches: null }), wanted)).toMatch(/town or jobs/)
    expect(boardFileProblem(boardFile({ grid: null }), wanted)).toMatch(/no grid/)
    const otherGrid = boardFile({ grid: { ...boardFile().grid, state: '19' } })
    expect(boardFileProblem(otherGrid, wanted)).toMatch(/no grid/)
    const noYear = boardFile({ grid: { ...boardFile().grid, landCoverYear: undefined } })
    expect(boardFileProblem(noYear, wanted)).toMatch(/no grid/)
  })

  it("refuses a file missing any of its states' town or jobs data", () => {
    const { townSites_44, industryJobs_44 } = boardFile().caches
    expect(boardFileProblem(boardFile({ caches: { townSites_44 } }), wanted)).toMatch(/state 44/)
    expect(boardFileProblem(boardFile({ caches: { industryJobs_44 } }), wanted)).toMatch(/state 44/)
    // A region of two states with only one's data
    const region = boardFile({ board: { key: KEY, states: [KEY, '25'] } })
    expect(boardFileProblem(region, wanted)).toMatch(/state 25/)
  })
})
