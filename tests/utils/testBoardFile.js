/**
 * Prebuilt board files for tests (see composables/setup/boardFile.js), and
 * a stand-in for our storage serving them.
 */

import { vi } from 'vitest'
import { BOARD_BUILD_VERSION, encodeBoardFile } from '@/composables/setup/boardFile'
import { makeTestGrid } from './testGrid'

/** Rhode Island's key, the board the test files are of */
export const KEY = '44'

/** The years the test files' data comes from */
export const FILE_WINDOW = { start: 2020, end: 2024, middle: 2022 }

/** A board file's path under the boards' address, as the manifest gives it */
export const FILE = 'boards/rhode-island-0123456789ab.json.gz'

/** The test files' grid: one cell */
export const FILE_GRID = makeTestGrid({
  rows: 1,
  cols: 1,
  cell: () => ({ elevation: 50, landCover: 300, roughness: 0.2 })
})

/**
 * A board file's contents.
 * @param {Object} [changes] - Anything to change from the usual
 * @returns {Object} The contents
 */
export function boardFile(changes = {}) {
  return {
    buildVersion: BOARD_BUILD_VERSION,
    board: { key: KEY, name: 'Rhode Island', states: [KEY] },
    dataWindow: FILE_WINDOW,
    caches: {
      townSites_44: { dataWindow: FILE_WINDOW, sites: [{ msa: '39300', name: 'Providence' }] },
      industryJobs_44: { dataWindow: FILE_WINDOW, employmentData: [{ industry: 3361 }] }
    },
    grid: {
      state: KEY,
      cellSize: 10000,
      landCoverYear: 2022,
      buildVersion: BOARD_BUILD_VERSION,
      board: null,
      grid: FILE_GRID
    },
    ...changes
  }
}

/**
 * A manifest listing a file for Rhode Island.
 * @returns {Object} The manifest
 */
export function manifest() {
  return {
    buildVersion: BOARD_BUILD_VERSION,
    boards: { [KEY]: { name: 'Rhode Island', file: FILE } }
  }
}

/**
 * Stands in for our storage: answers the manifest's and the board file's
 * addresses, and 404 for anything else. Replaces `fetch` until the test's
 * end (see `vi.unstubAllGlobals`).
 * @param {Object} [served]
 * @param {Object|null} [served.manifest] - The manifest; null to answer 404
 * @param {Object|null} [served.file] - The board file's contents; null to
 *   answer 404
 * @returns {Function} The stand-in, a mock, to ask what was fetched
 */
export function serveBoards({ manifest: listed = manifest(), file = boardFile() } = {}) {
  const fetch = vi.fn(async (url) => {
    if (url.endsWith(`/manifest-v${BOARD_BUILD_VERSION}.json`) && listed) {
      return new Response(JSON.stringify(listed))
    }
    if (url.endsWith(`/${FILE}`) && file) return new Response(encodeBoardFile(file))
    return new Response('', { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}
