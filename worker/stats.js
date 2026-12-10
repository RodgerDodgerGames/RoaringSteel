/**
 * The game stats endpoint (stats.js)
 *
 * Takes the anonymous game stats the game sends (see
 * src/composables/gameStats.js) at POST /api/stats and keeps each one as a
 * row of the `events` table in the stats database (D1, bound as `STATS`;
 * see wrangler.jsonc, and worker/migrations/ for the table).
 *
 * Anyone can post here, so every event is checked against the shape the
 * game sends, field by field, and only those fields are kept, each within
 * tight limits. Anything else is turned away with 400. A determined person
 * could still post made-up games; the stats are for a rough picture, and
 * that is a risk worth taking for a form with no login.
 *
 * Nothing about the sender is kept: not their address, their browser, or
 * even the time of day. Each row records only the date (UTC) it arrived,
 * and is keyed by a random id rather than a running number, so not even
 * the order the rows arrived in is kept: one player's events from the same
 * day can't be strung together by it.
 *
 * @module worker/stats
 */

/** The path the game posts its events to */
export const STATS_PATH = '/api/stats'

/** The largest event taken, in bytes. A real one is a few hundred. */
export const MAX_EVENT_BYTES = 2048

/** The kinds of event (see gameStats.js) */
const KINDS = new Set(['started', 'finished', 'setupFailed'])

/** Who can win: a person or a computer player */
const WINNERS = new Set(['person', 'bot'])

/** The most players of any one sort a game is taken to have */
const MAX_PLAYERS = 20

/**
 * A version of the game, such as "0.7.0", or a pre-release of one, such as
 * "1.0.0-rc.1"
 */
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.-]{1,20})?$/

/**
 * A board's key (see boardKey in src/composables/setup/boards.js): a
 * state's FIPS code, or "states:" and a list of them
 */
const BOARD_KEY = /^(\d{2}|states:\d{2}(,\d{2}){1,59})$/

/** A board's name: plain text, with no control characters */
const BOARD_NAME = /^[^\p{Cc}]{1,80}$/u

/** The name of a computer player's kind, a game setting, or a data source */
const NAME = /^[A-Za-z]{1,40}$/

/** The most kinds of computer player, or game settings, an event may list */
const MAX_NAMES = 10

/** Rounds and minutes past these are not a real game */
const MAX_ROUNDS = 10000
const MAX_MINUTES = 100000

/**
 * Whether a value is a whole number within limits.
 * @param {*} value - The value
 * @param {number} min - The smallest allowed
 * @param {number} max - The largest allowed
 * @returns {boolean}
 */
function isCount(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max
}

/**
 * Whether a value is a plain object (not an array, not null).
 * @param {*} value - The value
 * @returns {boolean}
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * An object of named values, checked and with its names sorted, as JSON:
 * sorted so that the same settings, or the same mix of computer players,
 * always read the same, and the stats can be grouped by them.
 * @param {*} value - What was sent
 * @param {Function} isValue - Whether each value is acceptable
 * @returns {string|null} The JSON, or null if anything about it is wrong
 */
function namedValues(value, isValue) {
  if (!isPlainObject(value)) return null
  const names = Object.keys(value)
  if (names.length > MAX_NAMES) return null
  if (!names.every((name) => NAME.test(name) && isValue(value[name]))) return null
  return JSON.stringify(Object.fromEntries(names.sort().map((name) => [name, value[name]])))
}

/**
 * Turns a posted event into the row to keep, if it is one the game could
 * have sent.
 * @param {*} event - The parsed body of the request
 * @param {string} day - The date it arrived, "YYYY-MM-DD"
 * @returns {Object|null} The row's values, by column (see the migrations),
 *   or null if the event is not acceptable
 */
export function eventRow(event, day) {
  if (!isPlainObject(event) || !KINDS.has(event.kind)) return null
  const { kind, version, board, boardName, prebuilt, people, botKinds, settings } = event
  if (typeof version !== 'string' || !VERSION.test(version)) return null
  if (typeof board !== 'string' || !BOARD_KEY.test(board)) return null
  if (typeof boardName !== 'string' || !BOARD_NAME.test(boardName)) return null
  if (typeof prebuilt !== 'boolean') return null
  if (!isCount(people, 0, MAX_PLAYERS)) return null

  const botKindsJson = namedValues(botKinds, (count) => isCount(count, 1, MAX_PLAYERS))
  const settingsJson = namedValues(settings, (setting) => typeof setting === 'boolean')
  if (botKindsJson === null || settingsJson === null) return null
  const bots = Object.values(botKinds).reduce((sum, count) => sum + count, 0)
  if (bots > MAX_PLAYERS || people + bots === 0) return null

  const row = {
    id: crypto.randomUUID(),
    day,
    kind,
    version,
    board,
    board_name: boardName,
    prebuilt: prebuilt ? 1 : 0,
    people,
    bots,
    bot_kinds: botKindsJson,
    settings: settingsJson,
    winner: null,
    winner_bot_kind: null,
    rounds: null,
    minutes: null,
    source: null
  }

  if (kind === 'finished') {
    const { winner, winnerBotKind, rounds, minutes } = event
    if (!WINNERS.has(winner)) return null
    // A computer player's win names its kind, one in the game; a person's names none
    if (winner === 'bot' ? !Object.hasOwn(botKinds, winnerBotKind) : winnerBotKind !== null) {
      return null
    }
    if (!isCount(rounds, 1, MAX_ROUNDS) || !isCount(minutes, 0, MAX_MINUTES)) return null
    Object.assign(row, { winner, winner_bot_kind: winnerBotKind, rounds, minutes })
  }

  if (kind === 'setupFailed') {
    if (typeof event.source !== 'string' || !NAME.test(event.source)) return null
    row.source = event.source
  }

  return row
}

/** The columns of the `events` table filled from a row, in order */
const COLUMNS = [
  'id',
  'day',
  'kind',
  'version',
  'board',
  'board_name',
  'prebuilt',
  'people',
  'bots',
  'bot_kinds',
  'settings',
  'winner',
  'winner_bot_kind',
  'rounds',
  'minutes',
  'source'
]

/** Inserts one row; its values are bound, never written into the SQL */
const INSERT = `INSERT INTO events (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')})`

/**
 * The body of a request, read only up to a limit, so that nobody can make
 * the Worker take in more than that: a body that says how long it is is
 * judged by that first, and one that doesn't is read in pieces until it
 * runs past the limit.
 * @param {Request} request - The request
 * @param {number} limit - The most bytes to read
 * @returns {Promise<string|null>} The body as text, or null if it is too big
 */
async function readLimited(request, limit) {
  if (Number(request.headers.get('Content-Length')) > limit) return null
  if (!request.body) return ''
  const reader = request.body.getReader()
  const pieces = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      return null
    }
    pieces.push(value)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const piece of pieces) {
    bytes.set(piece, at)
    at += piece.byteLength
  }
  return new TextDecoder().decode(bytes)
}

/**
 * Answers a request to the stats endpoint: keeps the event it carries, if
 * it is acceptable.
 *
 * - 204: kept.
 * - 405: not a POST.
 * - 403: posted from another website (a browser says where a request
 *   comes from in its Origin header; requests from outside a browser send
 *   none, and are taken).
 * - 413: too big.
 * - 400: not an event the game could have sent.
 * - 500: the database would not take it. The game ignores every answer, so
 *   this shows only to someone watching the Worker (`npx wrangler tail`):
 *   Workers Logs are not turned on (see wrangler.jsonc), so nothing is
 *   stored.
 *
 * @param {Request} request - The request
 * @param {{STATS: Object}} env - The Worker's bindings: STATS, the database
 * @param {Date} [now] - The time it arrived (for tests)
 * @returns {Promise<Response>}
 */
export async function handleStats(request, env, now = new Date()) {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } })
  }
  const origin = request.headers.get('Origin')
  if (origin !== null && origin !== new URL(request.url).origin) {
    return new Response(null, { status: 403 })
  }

  const body = await readLimited(request, MAX_EVENT_BYTES)
  if (body === null) return new Response(null, { status: 413 })
  let event
  try {
    event = JSON.parse(body)
  } catch {
    return new Response(null, { status: 400 })
  }
  const row = eventRow(event, now.toISOString().slice(0, 10))
  if (!row) return new Response(null, { status: 400 })

  try {
    await env.STATS.prepare(INSERT)
      .bind(...COLUMNS.map((column) => row[column]))
      .run()
  } catch (e) {
    // Only the database's own message: nothing from the event is logged
    console.error('Could not keep a game stats event:', e.message)
    return new Response(null, { status: 500 })
  }
  return new Response(null, { status: 204 })
}
