/**
 * Prebuilt Boards (prebuiltBoards.js)
 *
 * Fetches the prebuilt boards the board builder publishes (see
 * scripts/build-boards.mjs and boardFile.js), so a new game can start from
 * one file of ours instead of asking the government's servers for its data.
 *
 * The boards are served from `VITE_BOARDS_URL`:
 * - In production and on the preview site: our own storage
 *   (https://boards.roaringsteel.com), set in `.env`.
 * - On the dev server: `/boards`, which the dev server answers from the
 *   board builder's local output folder (see vite.config.js and
 *   `.env.development`).
 *
 * Under that address:
 * - `manifest-v<version>.json`: every board's current file for a board build
 *   version (see `manifestName`), by the board's key. Fetched afresh at each
 *   new game, as it changes whenever the boards are rebuilt.
 * - `boards/<name>-<hash>.json.gz`: the board files. A file's name changes
 *   whenever its contents do, so a file never changes once published and the
 *   browser keeps its copy for good. They are served gzipped, with a
 *   `Content-Encoding` header saying so, so the browser unzips them as they
 *   come.
 *
 * Nothing here stops a game: a board that can't be had prebuilt is built
 * live, as every board was before prebuilt boards (see the boards store).
 *
 * @module composables/setup/prebuiltBoards
 */

import { BOARD_BUILD_VERSION, decodeBoardFile, manifestName } from './boardFile'
import { fetchWithRetries, fetchWithTimeout, RequestError } from '@/composables/utils'

/** Where the prebuilt boards are served from; empty when there are none */
export const BOARDS_URL = import.meta.env.VITE_BOARDS_URL ?? ''

/**
 * Ceiling for fetching the manifest. It is small and answers at once from
 * our storage; one that takes longer means the storage can't be reached,
 * and the board is built live instead, so the player shouldn't wait long to
 * find out.
 */
const MANIFEST_TIMEOUT_MS = 10000

/**
 * Ceiling for each try at a board file. The biggest are about 650 KB, a few
 * seconds on a slow phone connection; this leaves room for a very slow one.
 */
const FILE_TIMEOUT_MS = 30000

/**
 * Tries at a board file before the board is built live instead: a second
 * for a storage hiccup, and no more, so a storage that has stalled costs the
 * player a minute at most before the live build starts.
 */
const FILE_ATTEMPTS = 2

/**
 * Whether a page address's query string asks for every board to be built
 * live, skipping the prebuilt boards: `?liveboards`. For testing live
 * building, and the setup's failures, on boards that are prebuilt.
 * @param {string} search - The query string, e.g. `window.location.search`
 * @returns {boolean} True to build every board live
 */
export function isLiveBoardsOn(search) {
  return new URLSearchParams(search).has('liveboards')
}

/** Whether this page load builds every board live (see `isLiveBoardsOn`) */
export const liveBoardsOnly =
  typeof window !== 'undefined' && isLiveBoardsOn(window.location.search)

/**
 * The address of a file under the boards' address.
 * @param {string} baseUrl - The boards' address, such as `BOARDS_URL`
 * @param {string} path - The file's path under it, such as
 *   "boards/iowa-1a2b3c4d5e6f.json.gz"
 * @returns {string} The file's address
 */
export function boardsFileUrl(baseUrl, path) {
  return `${baseUrl.replace(/\/+$/, '')}/${path}`
}

/**
 * Fetches the manifest of the boards this code plays: those of its own
 * board build version. Asked afresh each time rather than taken from the
 * browser's cache: it changes whenever the boards are rebuilt.
 * @param {string} [baseUrl] - The boards' address
 * @returns {Promise<Object>} The manifest (see scripts/boards/main.mjs)
 * @throws When it can't be fetched or read
 */
export async function fetchManifest(baseUrl = BOARDS_URL) {
  const url = boardsFileUrl(baseUrl, manifestName(BOARD_BUILD_VERSION))
  const response = await fetchWithTimeout(url, {
    timeoutMs: MANIFEST_TIMEOUT_MS,
    cache: 'no-cache'
  })
  if (!response.ok) {
    throw new RequestError(`Board manifest request failed: ${response.status}`, response.status)
  }
  return response.json()
}

/**
 * A board's entry in the manifest, if it lists a file for it.
 * @param {Object} manifest - The manifest
 * @param {string} key - The board's key (see `boardKey` in boards.js)
 * @returns {{file: string}|null} The entry, its `file` the file's path under
 *   the boards' address; null if the manifest has no file for the board
 */
export function boardEntry(manifest, key) {
  const entry = manifest?.boards?.[key]
  return typeof entry?.file === 'string' && entry.file !== '' ? entry : null
}

/**
 * Fetches a board file and reads it, typed arrays and all (see boardFile.js).
 * Tried again if the storage fails or the connection drops, as other
 * downloads are (see `fetchWithRetries`).
 * @param {string} file - The file's path under the boards' address, as the
 *   manifest gives it
 * @param {string} [baseUrl] - The boards' address
 * @returns {Promise<Object>} The board file's contents
 * @throws When it can't be fetched or read
 */
export async function fetchBoardFile(file, baseUrl = BOARDS_URL) {
  const response = await fetchWithRetries(boardsFileUrl(baseUrl, file), {
    timeoutMs: FILE_TIMEOUT_MS,
    attempts: FILE_ATTEMPTS
  })
  if (!response.ok) {
    throw new RequestError(`Board file request failed: ${response.status}`, response.status)
  }
  return decodeBoardFile(await response.text())
}

/**
 * What is wrong with a board file for the use it is wanted for, if
 * anything: it must be the board asked for, hold every one of its states'
 * town sites and jobs data and a grid with its year, and, for a new game, be
 * of the build version this code plays. (A saved game loads the file it was
 * played on, whatever its version.) A file with a state's data missing
 * would put a board in play that couldn't be set up, every time it was
 * tried; refused, the board is built live instead.
 * @param {Object} contents - The board file's contents
 * @param {Object} wanted
 * @param {string} wanted.key - The board's key
 * @param {number} [wanted.buildVersion] - The build version it must be of;
 *   left out, any
 * @returns {string|null} What is wrong, or null if nothing is
 */
export function boardFileProblem(contents, { key, buildVersion }) {
  if (contents?.board?.key !== key) {
    return `The board file is for board ${contents?.board?.key}, not ${key}`
  }
  if (buildVersion !== undefined && contents.buildVersion !== buildVersion) {
    return `The board file is of build version ${contents.buildVersion}, not ${buildVersion}`
  }
  const states = contents.board.states
  if (!Array.isArray(states) || states.length === 0) return 'The board file names no states'
  const missing = states.filter(
    (state) =>
      !contents.caches?.[`townSites_${state}`] || !contents.caches?.[`industryJobs_${state}`]
  )
  if (missing.length > 0) {
    return `The board file has no town or jobs data for state ${missing.join(', ')}`
  }
  const record = contents.grid
  const isGrid =
    record?.state === key &&
    record.grid &&
    Number.isFinite(record.cellSize) &&
    Number.isInteger(record.landCoverYear)
  if (!isGrid) return 'The board file has no grid for the board'
  return null
}
