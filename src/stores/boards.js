/**
 * Boards Store (boards.js)
 *
 * Puts prebuilt boards into play (see composables/setup/prebuiltBoards.js):
 * - For a new game, `installPrebuilt` looks the board up in the manifest of
 *   this code's board build version, downloads its file and puts its records
 *   into the browser's database, where the town setup and the grid then find
 *   them as they would their own caches. No government server is asked.
 * - For a saved game whose grid this browser no longer keeps,
 *   `savedBoardGrid` downloads the board file the save was played on, of
 *   whatever version, as the grid store's `gridForSave` asks.
 *
 * Either one hands back null, rather than failing, when the board can't be
 * had prebuilt: our storage can't be reached, the manifest has no file for
 * the board yet, or the file isn't right. The caller then builds the board
 * live, from the government's servers, as every board was built before.
 *
 * @module stores/boards
 */

import { defineStore } from 'pinia'
import { ref } from 'vue'
import { boardKey } from '@/composables/setup/boards'
import { BOARD_BUILD_VERSION } from '@/composables/setup/boardFile'
import {
  BOARDS_URL,
  boardEntry,
  boardFileProblem,
  fetchBoardFile,
  fetchManifest,
  liveBoardsOnly
} from '@/composables/setup/prebuiltBoards'
import { putBoard } from '@/composables/database'
import { debug } from '@/composables/debug'

export const useBoardsStore = defineStore('boards', () => {
  /**
   * Whether a prebuilt board is being looked up or downloaded, for the setup
   * screen to say so
   */
  const isDownloading = ref(false)

  /**
   * Readies the prebuilt board for a new game, if there is one: downloads
   * its file and puts its town data, jobs data and grid into the browser's
   * database (see `putBoard`).
   *
   * Skipped, so the board is built live, on a page opened with
   * `?liveboards` (see `isLiveBoardsOn`) and where no boards' address is
   * set.
   *
   * @param {Object} board - The board chosen (see boards.js)
   * @returns {Promise<{file: string, grid: Object}|null>} The board file's
   *   path, as the manifest gives it, and its grid record; null when the
   *   board is to be built live
   */
  async function installPrebuilt(board) {
    if (liveBoardsOnly || !BOARDS_URL) return null
    const key = boardKey(board)
    isDownloading.value = true
    try {
      const entry = boardEntry(await fetchManifest(), key)
      if (!entry) {
        debug.log(`No prebuilt board for ${key} at build version ${BOARD_BUILD_VERSION}`)
        return null
      }
      const contents = await fetchBoardFile(entry.file)
      const problem = boardFileProblem(contents, { key, buildVersion: BOARD_BUILD_VERSION })
      if (problem) throw new Error(problem)
      // Marked with the file it came from, so a saved game knows its board
      const grid = { ...contents.grid, board: entry.file }
      try {
        await putBoard(contents.caches, grid)
      } catch (e) {
        // Told apart from a miss above: the board was had, but this
        // browser's database can't take it (full, or blocked)
        console.warn(`Could not put the prebuilt board ${entry.file} in the database:`, e)
        return null
      }
      debug.log(`Playing the prebuilt board ${entry.file}`)
      return { file: entry.file, grid }
    } catch (e) {
      console.warn(`Could not use the prebuilt board for ${key}; building it live:`, e)
      return null
    } finally {
      isDownloading.value = false
    }
  }

  /**
   * Downloads the grid of the prebuilt board a saved game was played on.
   * The file is checked to be the board the save names, but may be of any
   * build version: the save's track was laid on that grid. Skipped, so the
   * grid is built live, on a page opened with `?liveboards`.
   * @param {string} file - The board file's path, as the save recorded it
   * @param {string} key - The board's key, as the save recorded it
   * @returns {Promise<Object|null>} The board's grid record (see
   *   `putGrid`), or null if the file can't be had
   */
  async function savedBoardGrid(file, key) {
    if (liveBoardsOnly || !BOARDS_URL) return null
    isDownloading.value = true
    try {
      const contents = await fetchBoardFile(file)
      const problem = boardFileProblem(contents, { key })
      if (problem) throw new Error(problem)
      return { ...contents.grid, board: file }
    } catch (e) {
      console.warn(`Could not download the saved game's board ${file}:`, e)
      return null
    } finally {
      isDownloading.value = false
    }
  }

  return { isDownloading, installPrebuilt, savedBoardGrid }
})
