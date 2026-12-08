/**
 * Board Files (boardFile.js)
 *
 * A prebuilt board, as one file: everything the game would otherwise fetch
 * from the government's servers to set up that board. The board builder
 * (scripts/build-boards.mjs) writes these ahead of time, so a player can
 * start a game without waiting on those servers, or being stopped when one
 * is down.
 *
 * A board file holds:
 * - `buildVersion`: the rules it was built by (see `BOARD_BUILD_VERSION`)
 * - `board`: the board's key, name and states
 * - `dataWindow`: the years the board's data comes from
 * - `caches`: each of the board's states' town sites ("townSites_27") and
 *   jobs data ("industryJobs_27"), under the names the database keeps them by
 * - `grid`: the board's grid record, as `putGrid` keeps it
 *
 * The caches and the grid are exactly what a live setup leaves in the
 * browser's database (see database.js). So playing one means putting those
 * records into the database, after which the game sets the board up from
 * them as it would from its own caches (see composables/setup/prebuiltBoards.js).
 * The towns themselves (their sizes, industries and spacing) are made from
 * the sites at every game start, so the files never go stale when those
 * rules change: only a change to the sites, the jobs data or the grid needs
 * new files, and a new build version.
 *
 * The grid's terrain is in typed arrays (see cellGrid.js), which JSON can't
 * hold. Each is written as its raw bytes in base64, tagged with its type, and
 * read back as the same array. The bytes are in the order the computer keeps
 * them, which is little-endian on every computer and phone the game runs on.
 *
 * @module composables/setup/boardFile
 */

/**
 * The board build version: which rules a board was built by. Raise it
 * whenever a board built by the old code would be wrong for the new:
 * - the grid is built differently: its cells (the cell budget, pixels per
 *   cell), its terrain costs (config/nlcd.js), its water or its roughness;
 * - the town sites or jobs data are worked out or kept differently;
 * - a board file holds something new, or holds it differently.
 *
 * One number serves both kinds of board:
 * - A prebuilt board file records the version it was built by
 *   (`buildVersion`), and each version has its own manifest (see
 *   `manifestName`). A new game plays only a file of the version its code is
 *   at, and builds the board live when there is none, so a release that
 *   changes the rules never plays an old file. The board builder
 *   (scripts/build-boards.mjs) writes files of the version in the code it
 *   runs.
 * - Every grid kept in the browser's database records the version it was
 *   built by (see the grid store's `keepGrid`), and a new game uses only a
 *   kept grid of the current one. This took over from raising the
 *   database's own version to clear the kept grids (see database.js).
 *
 * A saved game records the version of the grid it was played on, and goes
 * on loading the grid of that version while one is still to be had (see the
 * grid store's `gridForSave`): its track was laid on that grid.
 *
 * History: 1 was the first prebuilt boards (#197). 2 (2026-12-07) came with
 * a bigger cell budget (150,000), 24 pixels to a cell and open water priced
 * at 1,000, and with the version first recorded on kept grids, so every grid
 * kept before it is retired. 3 (2026-12-08) went back to 16 pixels to a
 * cell, as at 1: 24 cost about four times the requests, and on the smaller
 * boards only cut the 30-meter land cover into pixels finer than it is.
 */
export const BOARD_BUILD_VERSION = 3

/**
 * The name of the manifest listing the prebuilt boards of a build version:
 * every board's current file, by the board's key (see `boardKey` in
 * boards.js). Each version's boards are listed apart, so the live site and
 * the preview site can each find the boards their own code plays while the
 * two are at different versions.
 * @param {number} version - The board build version
 * @returns {string} Such as "manifest-v2.json"
 */
export function manifestName(version) {
  return `manifest-v${version}.json`
}

/** The key that marks an encoded typed array in a board file's JSON */
const TYPED_ARRAY_TAG = '$typedArray'

/** The typed arrays a board file may hold, by name */
const TYPED_ARRAYS = {
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array
}

/**
 * Bytes as base64 text. Built up in slices: a whole grid's array, passed to
 * `String.fromCharCode` at once, would be more arguments than a function
 * call may take.
 * @param {Uint8Array} bytes - The bytes
 * @returns {string} Base64
 */
function bytesToBase64(bytes) {
  const SLICE = 0x8000
  let binary = ''
  for (let start = 0; start < bytes.length; start += SLICE) {
    binary += String.fromCharCode(...bytes.subarray(start, start + SLICE))
  }
  return btoa(binary)
}

/**
 * Base64 text as bytes.
 * @param {string} base64 - Base64
 * @returns {Uint8Array} The bytes
 */
function base64ToBytes(base64) {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/**
 * A board file's contents as JSON text, its typed arrays as tagged base64.
 * @param {Object} board - The board file's contents (see the module's notes)
 * @returns {string} JSON
 */
export function encodeBoardFile(board) {
  return JSON.stringify(board, (key, value) => {
    if (!ArrayBuffer.isView(value) || value instanceof DataView) return value
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    return { [TYPED_ARRAY_TAG]: value.constructor.name, base64: bytesToBase64(bytes) }
  })
}

/**
 * A board file's contents from its JSON text, with its typed arrays back as
 * typed arrays.
 * @param {string} json - What `encodeBoardFile` wrote
 * @returns {Object} The board file's contents
 * @throws {Error} When the file names a typed array that doesn't exist
 */
export function decodeBoardFile(json) {
  return JSON.parse(json, (key, value) => {
    const type = value?.[TYPED_ARRAY_TAG]
    if (type === undefined) return value
    const ArrayType = TYPED_ARRAYS[type]
    if (!ArrayType) throw new Error(`Board file has an unknown kind of array: ${type}`)
    const bytes = base64ToBytes(value.base64)
    return new ArrayType(bytes.buffer, 0, bytes.byteLength / ArrayType.BYTES_PER_ELEMENT)
  })
}
