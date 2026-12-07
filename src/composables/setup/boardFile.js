/**
 * Board Files (boardFile.js)
 *
 * A prebuilt board, as one file: everything the game would otherwise fetch
 * from the government's servers to set up that board. The board builder
 * (scripts/build-boards.mjs) writes these ahead of time, so a player can
 * start a game without waiting on those servers, or being stopped when one
 * is down.
 *
 * What a board file holds is exactly what a live setup leaves in the
 * browser's database (see database.js):
 * - `caches`: each of the board's states' town sites ("townSites_27") and
 *   jobs data ("industryJobs_27"), under the names the database keeps them by
 * - `grid`: the board's grid record, as `putGrid` keeps it
 *
 * So loading one means putting those records into the database, after which
 * the game sets the board up from them as it would from its own caches. The
 * towns themselves (their sizes, industries and spacing) are made from the
 * sites at every game start, as they are now, so the files never go stale
 * when those rules change: only a change to the sites, the jobs data or the
 * grid needs new files.
 *
 * The grid's terrain is in typed arrays (see cellGrid.js), which JSON can't
 * hold. Each is written as its raw bytes in base64, tagged with its type, and
 * read back as the same array. The bytes are in the order the computer keeps
 * them, which is little-endian on every computer and phone the game runs on.
 *
 * @module composables/setup/boardFile
 */

/**
 * The version of the board file's layout. Raise it whenever what a file
 * holds, or how, changes in a way an older game couldn't read; the board
 * builder writes it into every file, and a game only loads the versions it
 * knows.
 */
export const BOARD_FORMAT_VERSION = 1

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
