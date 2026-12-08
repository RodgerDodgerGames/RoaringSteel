/**
 * The Board Builder's Network (scripts/boards/network.mjs)
 *
 * Stands in for `fetch` while the board builder runs the game's setup code,
 * which asks for data exactly as it does in a browser. Every request the
 * setup makes comes through here, which:
 *
 * - **Keeps a copy of every download**, filed by its address (see
 *   `copyKey`). When the way boards are built changes, they can be built
 *   again from the copies alone (the `offline` mode), without asking the
 *   government's servers for anything. A copy is kept of every answer
 *   that isn't a failure (see `isFailure`), a "not found" included, so a
 *   rebuild from the copies gets the answers the setup got.
 * - **Paces each server**, leaving a gap between the requests it starts to
 *   the same host (see `HOST_GAPS_MS`), with a pause between boards on top
 *   (see main.mjs). The game's own setup asks a few at a time; for one
 *   player that is nothing, but the builder sets up dozens of boards in a
 *   row, so it keeps its pace light.
 * - **Says who it is**: an honest User-Agent naming the game and its code.
 * - **Serves the game's own files** (the water data, the list of industries)
 *   from public/, as the site would at "/data/…".
 * - **Notes how every request ended**, so a board built while a request
 *   failed can be refused rather than published with a gap in it (see
 *   `isFailure`).
 *
 * Modes:
 * - `live` (the default): every address is fetched afresh, once per run;
 *   later asks in the same run get the copy just made. That's how new data
 *   gets in.
 * - `reuse`: a copy kept from an earlier run is used where there is one,
 *   and only the rest is fetched. For trying the builder out without asking
 *   the servers again, and for the monthly refresh, which needs only the
 *   new data. Two kinds of answer are never reused, as they say what the
 *   newest data is, which a kept copy may no longer know (see
 *   `asksWhatsNewest`): a lookup of the newest year, and a "not found",
 *   which the setup takes to mean a release isn't out yet.
 * - `offline`: copies only. An address with no copy fails.
 *
 * @module scripts/boards/network
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

/** What the builder calls itself to the servers it asks */
export const USER_AGENT =
  'RoaringSteelBoardBuilder/1.0 (+https://github.com/RodgerDodgerGames/RoaringSteel)'

/**
 * The least time between two requests started to one host, in ms. The
 * government's servers get the most room; the AWS elevation tiles, a
 * static bucket built for heavy use, the least. A host not listed gets
 * `DEFAULT_HOST_GAP_MS`.
 *
 * The wait for a turn counts against the game's own time limit for the
 * request (15 to 30 seconds), so no request waits longer than
 * `MAX_TURN_WAIT_MS` for its turn (see `createPacer`). The setup mostly asks
 * a few at a time (at most four land cover pictures at once, so the last
 * waits about 3 seconds), but now and then it asks for dozens at once.
 */
export const HOST_GAPS_MS = {
  'api.census.gov': 500,
  'tigerweb.geo.census.gov': 500,
  'dmsdata.cr.usgs.gov': 1000,
  's3.amazonaws.com': 100
}

/** The gap for a host not in `HOST_GAPS_MS` */
export const DEFAULT_HOST_GAP_MS = 500

/**
 * The longest a request waits for its turn, in ms: well under the game's
 * shortest time limit for a request, the Census Bureau's 15 seconds.
 */
export const MAX_TURN_WAIT_MS = 10000

/**
 * The query parameters that carry a key, left out of the address a copy is
 * filed under. The key isn't part of what was asked, and the copies' index
 * shouldn't hold it.
 */
const KEY_PARAMS = ['key', 'access_token']

/** The type a file from public/ is served as, by extension */
const PUBLIC_TYPES = {
  '.json': 'application/json',
  '.geojson': 'application/geo+json',
  '.csv': 'text/csv',
  '.png': 'image/png'
}

/** HTTP statuses whose answers have no body, which `Response` refuses one for */
const NO_BODY_STATUSES = new Set([101, 204, 205, 304])

/**
 * The address a download's copy is filed under: the address asked for, less
 * any key in it.
 * @param {string} url - The address asked for
 * @returns {string} The same address with its key parameters taken out
 */
export function copyKey(url) {
  const parsed = new URL(url)
  KEY_PARAMS.forEach((param) => parsed.searchParams.delete(param))
  return parsed.toString()
}

/**
 * Whether an address asks what the newest data is, rather than for data:
 * - the jobs data's year lookup, one state's total employment by quarter
 *   (see `fetchDataWindow` in dataWindow.js), which the jobs data's own
 *   requests never ask for by state alone;
 * - the land cover server's description, which lists its years (see
 *   `fetchLandCoverYears` in useLandCoverAPI.js).
 * Their addresses stay the same as the answers change (the year lookup's
 * changes only with the calendar year), so in `reuse` mode a kept copy
 * would go on giving last time's newest year, and the refresh would never
 * see the new data it is looking for.
 * @param {string} key - The address, as `copyKey` gives it
 * @returns {boolean} True if it asks what the newest data is
 */
export function asksWhatsNewest(key) {
  const { host, pathname, searchParams } = new URL(key)
  if (searchParams.get('REQUEST') === 'GetCapabilities') return true
  return (
    host === 'api.census.gov' &&
    pathname.endsWith('/timeseries/qwi/sa') &&
    (searchParams.get('for') ?? '').startsWith('state:')
  )
}

/**
 * Whether a request's outcome counts as a failure: no answer at all (a
 * dropped connection, a time-out, no saved copy), or an answer a later try
 * might change (a server error, or the server asking to wait: the answers
 * the game itself tries again; see `fetchWithRetries` in utils.js).
 *
 * Any other answer is the server's considered reply, failure or not, and
 * the setup expects some: it asks for the newest year of population data
 * and takes a 404 to mean "not out yet, try the year before". A player's
 * browser would get the same reply, and so would the next build, so it
 * leaves no gap peculiar to this build. Whatever such a reply leaves out
 * (a state's towns, a patch of terrain) the board's own checks catch.
 *
 * @param {number|string} outcome - The HTTP status, or what went wrong
 * @returns {boolean} True if it failed
 */
export function isFailure(outcome) {
  return typeof outcome !== 'number' || outcome >= 500 || outcome === 408 || outcome === 429
}

/**
 * Hands out turns to start a request, per host, at least the host's gap
 * apart, but never more than `MAX_TURN_WAIT_MS` away. When the setup asks a
 * host for so many at once that the queue would run past that, the rest
 * start at the limit together, as a browser would send them: better a
 * burst than a request timed out before it was ever sent, which would
 * fail its board.
 * @param {function(string): number} gapFor - The gap for a host, in ms
 * @param {function(): number} [now] - The time, in ms (for tests)
 * @returns {function(string): number} Takes a turn for a host, and returns
 *   how long to wait for it, in ms
 */
export function createPacer(gapFor, now = Date.now) {
  /** The next free turn for each host */
  const nextTurn = new Map()
  return (host) => {
    const time = now()
    const next = nextTurn.get(host) ?? 0
    const turn = Math.min(Math.max(time, next), time + MAX_TURN_WAIT_MS)
    nextTurn.set(host, Math.max(next, turn + gapFor(host)))
    return turn - time
  }
}

/**
 * How a request ended, from its answer: its status, unless the answer is a
 * failure wrapped in a success. TIGERweb (an ArcGIS server) answers a query
 * it couldn't run with a 200 whose JSON says `{"error": {"code": 500}}`;
 * the game reads that and tries again, so the builder must count it as the
 * failure it is, and keep no copy of it for the next try to get.
 * @param {number} status - The HTTP status
 * @param {Buffer|null} body - The answer's body
 * @returns {number|string} The status, or what went wrong
 */
export function outcomeOf(status, body) {
  if (!body || body[0] !== 0x7b) return status // not a JSON object ("{")
  let code
  try {
    code = JSON.parse(body.toString('utf8'))?.error?.code
  } catch {
    return status
  }
  return Number.isInteger(code) && isFailure(code) ? `Error ${code} in a ${status} answer` : status
}

/**
 * The builder's stand-in for `fetch` (see the module's notes).
 * @param {Object} options
 * @param {string} options.publicDir - The game's public/ folder
 * @param {string} options.copiesDir - Where the downloads' copies are kept
 * @param {'live'|'reuse'|'offline'} [options.mode] - See the module's notes
 * @param {Function} [options.realFetch] - The real `fetch`
 * @param {function(string): number} [options.gapFor] - The gap between
 *   requests to a host, in ms (see `HOST_GAPS_MS`)
 * @returns {{fetch: Function, takeOutcomes: function(): Map<string, number|string>}}
 *   `fetch`, to put in place of the real one; `takeOutcomes`, how each
 *   address asked for since the last call ended (its last try's outcome, by
 *   `copyKey`), which it then forgets. A request started before that call
 *   and ending after it (one a board that failed early left behind) is
 *   counted against neither, so it can't fail the next board.
 */
export function createNetwork({
  publicDir,
  copiesDir,
  mode = 'live',
  realFetch = fetch,
  gapFor = (host) => HOST_GAPS_MS[host] ?? DEFAULT_HOST_GAP_MS
}) {
  const pace = createPacer(gapFor)
  /** The addresses fetched afresh this run, whose copies are now current */
  const fetchedThisRun = new Set()
  /** How each address asked for ended, since the last `takeOutcomes` */
  let outcomes = new Map()
  /** How many times `takeOutcomes` has been called: which board is building */
  let generation = 0

  /** Where an address's copy is kept: its body, and what it was */
  function copyPaths(key) {
    const hash = createHash('sha256').update(key).digest('hex')
    const dir = join(copiesDir, hash.slice(0, 2))
    return { dir, body: join(dir, `${hash}.body`), meta: join(dir, `${hash}.json`) }
  }

  /** The kept copy of an address as a response, or null if there is none */
  async function readCopy(key) {
    const paths = copyPaths(key)
    try {
      const meta = JSON.parse(await readFile(paths.meta, 'utf8'))
      const body = NO_BODY_STATUSES.has(meta.status) ? null : await readFile(paths.body)
      return new Response(body, { status: meta.status, headers: meta.headers })
    } catch (e) {
      if (e.code === 'ENOENT') return null
      throw e
    }
  }

  /** Keeps a copy of an answer */
  async function writeCopy(key, status, headers, body) {
    const paths = copyPaths(key)
    await mkdir(paths.dir, { recursive: true })
    await writeFile(paths.body, body)
    const meta = { url: key, status, headers, fetchedAt: new Date().toISOString() }
    await writeFile(paths.meta, JSON.stringify(meta, null, 2))
  }

  /** One of the game's own files, from public/ */
  async function publicFile(path) {
    try {
      const body = await readFile(join(publicDir, path))
      const type = PUBLIC_TYPES[extname(path)] ?? 'application/octet-stream'
      return new Response(body, { status: 200, headers: { 'content-type': type } })
    } catch (e) {
      if (e.code === 'ENOENT') return new Response(null, { status: 404 })
      throw e
    }
  }

  /**
   * Fetches an address from its server, pacing it, and keeps a copy unless
   * it failed.
   * @returns {Promise<{response: Response, outcome: number|string}>}
   */
  async function fetchAfresh(url, key, init) {
    const wait = pace(new URL(url).host)
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    const response = await realFetch(url, {
      ...init,
      headers: { ...init?.headers, 'User-Agent': USER_AGENT }
    })
    const body = NO_BODY_STATUSES.has(response.status)
      ? null
      : Buffer.from(await response.arrayBuffer())
    const headers = { 'content-type': response.headers.get('content-type') ?? '' }
    const outcome = outcomeOf(response.status, body)
    if (!isFailure(outcome)) {
      await writeCopy(key, response.status, headers, body ?? Buffer.alloc(0))
      fetchedThisRun.add(key)
    }
    return {
      response: new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers
      }),
      outcome
    }
  }

  async function networkFetch(input, init) {
    const url = typeof input === 'string' ? input : input.url
    if (url.startsWith('/')) return publicFile(url)

    const key = copyKey(url)
    const started = generation
    /** Notes how the request ended, if its board is still the one building */
    const note = (outcome) => {
      if (started === generation) outcomes.set(key, outcome)
    }
    try {
      const fetchedNow = fetchedThisRun.has(key)
      const reusing = mode === 'reuse' && !fetchedNow
      const useCopy = fetchedNow || mode === 'offline' || (reusing && !asksWhatsNewest(key))
      const copy = useCopy ? await readCopy(key) : null
      // Reusing, a kept "not found" is asked again: a release that wasn't
      // out when it was kept may be out now
      if (copy && !(reusing && copy.status === 404)) {
        note(copy.status)
        return copy
      }
      if (mode === 'offline') throw new Error(`No saved copy of ${key}`)
      const { response, outcome } = await fetchAfresh(url, key, init)
      note(outcome)
      return response
    } catch (e) {
      note(e.message || String(e))
      throw e
    }
  }

  function takeOutcomes() {
    const taken = outcomes
    outcomes = new Map()
    generation++
    return taken
  }

  return { fetch: networkFetch, takeOutcomes }
}
