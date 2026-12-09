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
 * - **Is patient with each server** (#213). The game's own setup asks a
 *   few at a time, gives each request 10 to 30 seconds and soon asks again;
 *   for one player that is nothing, but the builder sets up dozens of boards
 *   in a row, and a refresh has no deadline. So it asks the government's
 *   servers one request at a time, with a gap between them (see `HOSTS`),
 *   gives each try two minutes (`TRY_TIMEOUT_MS`), and when a server
 *   struggles (a try times out, fails or is told to wait) leaves it alone
 *   for a while before asking again, longer each time (`BACK_OFF_MS`). A
 *   board gives up after half an hour waiting out a struggling server
 *   (`BOARD_PATIENCE_MS`). The builder swaps the game's own time limits
 *   and tries again out for its own (see requests.mjs), leaving all of it
 *   to this; there's a pause between boards on top (see main.mjs).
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
 * How the builder asks each host: the least time between two requests it
 * starts there (`gapMs`), and how many may be under way at once
 * (`inFlight`). The government's servers (the Census Bureau's data and
 * TIGERweb, and the USGS land cover server) get one at a time; the AWS
 * elevation tiles, a static bucket built for heavy use, the game's own six
 * at a time. A host not listed gets `DEFAULT_HOST`.
 *
 * The setup often asks for many at once (four land cover pictures, dozens
 * of Census lookups); the rest wait their turn here. No time limit of the
 * game's runs meanwhile (see requests.mjs), so a request can wait as long
 * as it takes.
 */
export const HOSTS = {
  'api.census.gov': { gapMs: 500, inFlight: 1 },
  'tigerweb.geo.census.gov': { gapMs: 500, inFlight: 1 },
  'dmsdata.cr.usgs.gov': { gapMs: 1000, inFlight: 1 },
  's3.amazonaws.com': { gapMs: 100, inFlight: 6 }
}

/** How a host not in `HOSTS` is asked: as gently as a government server */
export const DEFAULT_HOST = { gapMs: 500, inFlight: 1 }

/**
 * How long one try at a request may take, answer and all, in ms. Far more
 * than any answer takes when a server is well (the slowest, a land cover
 * picture, about a second): a server that is merely slow gets to finish
 * rather than be asked again, as a request given up on is likely still
 * worked on at the other end.
 */
export const TRY_TIMEOUT_MS = 2 * 60 * 1000

/**
 * How long to leave a struggling host alone before asking it anything more,
 * in ms, after one failed try, then two in a row, three, and four or more
 * (see `createGate`). A server that asks for longer (a Retry-After header)
 * gets that instead, up to the last of these.
 */
export const BACK_OFF_MS = [30, 60, 120, 300].map((seconds) => seconds * 1000)

/**
 * How long a board waits out a struggling server before it gives up, in
 * ms: from the server's first failure in a row (or the board's start, if
 * later) to when it would next be asked. Once that would pass it, the
 * request that failed last fails the board, and the board's requests after
 * it fail at once, without asking. A board failed so is tried again
 * at the end of the run (see `buildBoards` in main.mjs), and if it fails
 * again keeps its previous file until the next refresh.
 */
export const BOARD_PATIENCE_MS = 30 * 60 * 1000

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

/** The real clock: the time, and a wait */
const REAL_CLOCK = {
  now: Date.now,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Hands out turns to ask each host, and keeps track of how it's coping:
 * - at most the host's `inFlight` requests under way at once; the rest
 *   wait their turn, first come first served;
 * - each started at least the host's `gapMs` after the one before;
 * - after a failed try, nothing more started there until a back-off has
 *   passed: the next of `backOffMs` for each failure in a row, the last
 *   over and over. A server that asks for longer (Retry-After) gets it, up
 *   to that last; beyond it, its board's patience decides. Each success
 *   steps back down one, so a host that has recovered is soon asked at its
 *   usual pace, and one that is still unsteady isn't rushed.
 *
 * Tries under way together that fail together (on a host that allows
 * several at once) are one bad patch, not several: only the first to fail
 * climbs the ladder. A try started before the last failure was reported
 * doesn't climb it again.
 *
 * The caller reports how each try went before giving up its place, so the
 * next request in line waits out a back-off its try brought on.
 *
 * @param {function(string): {gapMs: number, inFlight: number}} settingsFor -
 *   How to ask a host (see `HOSTS`)
 * @param {number[]} backOffMs - The back-offs after one failure in a row,
 *   two, and so on (see `BACK_OFF_MS`)
 * @param {{now: function(): number, sleep: function(number): Promise}} [clock] -
 *   The time and a wait, in ms (for tests)
 * @returns {{take: Function, release: Function, succeeded: Function,
 *   failed: Function, failingSince: Function}} See each below
 */
export function createGate(settingsFor, backOffMs, clock = REAL_CLOCK) {
  /**
   * Each host's places taken, requests waiting their turn, next start, end
   * of its back-off, step on the ladder, when its failures in a row began,
   * and when the last was reported
   */
  const hosts = new Map()
  function hostState(host) {
    let state = hosts.get(host)
    if (!state) {
      state = {
        busy: 0,
        waiting: [],
        nextStart: 0,
        backOffUntil: 0,
        failures: 0,
        failingSince: null,
        lastFailureAt: -Infinity
      }
      hosts.set(host, state)
    }
    return state
  }

  /**
   * Waits for a turn to start a request to a host: a place among those it
   * allows at once, then the host's gap after the last start and the end of
   * any back-off, one set meanwhile included.
   * @param {string} host - The host
   * @param {function(): boolean} [wanted] - Whether the request is still
   *   wanted. Asked on getting a place and again before starting: one no
   *   longer wanted (its board gave up while it waited) gives its place
   *   straight back, rather than wait out a back-off for nothing.
   * @returns {Promise<boolean>} True when it's the request's turn; false
   *   when it's no longer wanted, and holds no place
   */
  async function take(host, wanted = () => true) {
    const state = hostState(host)
    if (state.busy < settingsFor(host).inFlight) state.busy++
    // Handed the place by `release` when one is given up
    else await new Promise((resolve) => state.waiting.push(resolve))
    if (!wanted()) {
      release(host)
      return false
    }
    const startAt = Math.max(clock.now(), state.nextStart, state.backOffUntil)
    state.nextStart = startAt + settingsFor(host).gapMs
    let wait = startAt - clock.now()
    while (wait > 0) {
      await clock.sleep(wait)
      // A try under way meanwhile may have failed and set a back-off
      wait = state.backOffUntil - clock.now()
    }
    if (!wanted()) {
      release(host)
      return false
    }
    return true
  }

  /** Gives up a place, once a try is over (and reported) */
  function release(host) {
    const state = hostState(host)
    const next = state.waiting.shift()
    // The place passes straight on, so no newcomer can take it first
    if (next) next()
    else state.busy--
  }

  /** Reports a try that succeeded: the host steps back down the ladder */
  function succeeded(host) {
    const state = hostState(host)
    state.failures = Math.max(0, state.failures - 1)
    state.failingSince = null
  }

  /**
   * Reports a try that failed, backing the host off.
   * @param {string} host - The host
   * @param {number} [retryAfterMs] - How long the server asked to be left
   *   alone, in ms (see `retryAfterMs`)
   * @param {number} [triedAt] - When the try started
   * @returns {number} How long until the host may be asked again, in ms
   */
  function failed(host, retryAfterMs = 0, triedAt = clock.now()) {
    const state = hostState(host)
    const time = clock.now()
    state.failingSince ??= time
    if (triedAt >= state.lastFailureAt) {
      const longest = backOffMs[backOffMs.length - 1]
      const backOff = Math.min(Math.max(backOffMs[state.failures], retryAfterMs), longest)
      state.failures = Math.min(state.failures + 1, backOffMs.length - 1)
      state.backOffUntil = Math.max(state.backOffUntil, time + backOff)
    }
    state.lastFailureAt = time
    return Math.max(0, state.backOffUntil - time)
  }

  /**
   * When the host's failures in a row began.
   * @returns {number|null} The time, in ms; null if its last try succeeded
   */
  function failingSince(host) {
    return hostState(host).failingSince
  }

  return { take, release, succeeded, failed, failingSince }
}

/**
 * How long a server asks to be left alone, from its Retry-After header:
 * a number of seconds, or a time.
 * @param {string|null} value - The header
 * @param {number} now - The time, in ms
 * @returns {number} The wait, in ms; 0 if it asks none (or makes no sense)
 */
export function retryAfterMs(value, now) {
  if (!value) return 0
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  const at = Date.parse(value)
  return Number.isNaN(at) ? 0 : Math.max(0, at - now)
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
 * @param {function(string): {gapMs: number, inFlight: number}} [options.settingsFor] -
 *   How to ask a host (see `HOSTS`)
 * @param {number} [options.tryTimeoutMs] - See `TRY_TIMEOUT_MS`
 * @param {number[]} [options.backOffMs] - See `BACK_OFF_MS`
 * @param {number} [options.patienceMs] - See `BOARD_PATIENCE_MS`
 * @param {{now: function(): number, sleep: function(number): Promise}} [options.clock] -
 *   The time and a wait, in ms (for tests)
 * @param {function(string)} [options.log] - Where to say a server is
 *   struggling and the builder is waiting it out
 * @returns {{fetch: Function, takeOutcomes: function(): Map<string, number|string>}}
 *   `fetch`, to put in place of the real one; `takeOutcomes`, how each
 *   address asked for since the last call ended (its last try's outcome, by
 *   `copyKey`), which it then forgets, starting the next board's patience
 *   afresh. A request started before that call (one a board that failed
 *   early left behind) is counted against neither board, so it can't fail
 *   the next, and isn't tried again.
 */
export function createNetwork({
  publicDir,
  copiesDir,
  mode = 'live',
  realFetch = fetch,
  settingsFor = (host) => HOSTS[host] ?? DEFAULT_HOST,
  tryTimeoutMs = TRY_TIMEOUT_MS,
  backOffMs = BACK_OFF_MS,
  patienceMs = BOARD_PATIENCE_MS,
  clock = REAL_CLOCK,
  log = console.log
}) {
  const gate = createGate(settingsFor, backOffMs, clock)
  /** The addresses fetched afresh this run, whose copies are now current */
  const fetchedThisRun = new Set()
  /** How each address asked for ended, since the last `takeOutcomes` */
  let outcomes = new Map()
  /** How many times `takeOutcomes` has been called: which board is building */
  let generation = 0
  /** When the board building started, in ms */
  let boardStarted = clock.now()
  /** Whether that board has spent its patience, and asks nothing more */
  let gaveUp = false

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
   * One try at an address, answer and all, under `tryTimeoutMs`.
   * @returns {Promise<{status: number, statusText: string, headers: Object,
   *   body: Buffer|null, retryAfter: string|null}>} The answer, read
   * @throws {Error} When it got no answer, in time or at all
   */
  async function tryOnce(url, init) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), tryTimeoutMs)
    try {
      const response = await realFetch(url, {
        ...init,
        signal: controller.signal,
        headers: { ...init?.headers, 'User-Agent': USER_AGENT }
      })
      const body = NO_BODY_STATUSES.has(response.status)
        ? null
        : Buffer.from(await response.arrayBuffer())
      return {
        status: response.status,
        statusText: response.statusText,
        headers: { 'content-type': response.headers.get('content-type') ?? '' },
        body,
        retryAfter: response.headers.get('retry-after')
      }
    } catch (e) {
      // Cut off by the time limit: say so, rather than the bare "This
      // operation was aborted"
      if (controller.signal.aborted) {
        throw new Error(`No answer within ${tryTimeoutMs / 1000} seconds`, { cause: e })
      }
      throw e
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Fetches an address from its server, patiently (see the module's
   * notes), and keeps a copy unless it failed: tries it, and while it
   * fails, leaves its host alone a while (see `createGate`) and tries
   * again, until the board's patience is spent.
   * @param {number} started - The board it was asked for (see `generation`)
   * @returns {Promise<{response: Response, outcome: number|string}>} The
   *   last try's answer, and how it ended
   * @throws {Error} When the last try got no answer, or it wasn't asked at
   *   all: its board gave up, or was over, while it waited its turn
   */
  async function fetchAfresh(url, key, init, started) {
    const host = new URL(url).host
    const forThisBoard = () => started === generation
    for (;;) {
      if (!(await gate.take(host, () => forThisBoard() && !gaveUp))) {
        throw new Error(
          forThisBoard()
            ? 'Not asked: its board gave up on a struggling server'
            : 'Not asked: the board it was for is over'
        )
      }
      const triedAt = clock.now()
      let answer = null
      let outcome
      try {
        answer = await tryOnce(url, init)
        outcome = outcomeOf(answer.status, answer.body)
      } catch (e) {
        outcome = e
      }
      const failed = outcome instanceof Error || isFailure(outcome)
      let backOff = 0
      if (!failed) gate.succeeded(host)
      else {
        backOff = gate.failed(host, retryAfterMs(answer?.retryAfter, clock.now()), triedAt)
        // The board gives up if, by the time the host may be asked again,
        // it will have been failing (in this board) longer than its patience
        if (forThisBoard()) {
          const since = Math.max(gate.failingSince(host), boardStarted)
          gaveUp ||= clock.now() + backOff - since >= patienceMs
        }
      }
      // After the board's patience is settled, so the next in line knows
      // whether it's still wanted, and waits out this try's back-off if so
      gate.release(host)

      if (!failed) {
        await writeCopy(key, answer.status, answer.headers, answer.body ?? Buffer.alloc(0))
        fetchedThisRun.add(key)
      }
      // Tried again unless its board gave up, or is over
      if (failed && forThisBoard()) {
        const why = outcome instanceof Error ? outcome.message : outcome
        if (!gaveUp) {
          log(`  ${host}: ${why}; asking again in ${Math.round(backOff / 1000)}s`)
          continue
        }
        log(`  ${host}: ${why}; giving up on this board`)
      }
      if (outcome instanceof Error) throw outcome
      return {
        response: new Response(answer.body, {
          status: answer.status,
          statusText: answer.statusText,
          headers: answer.headers
        }),
        outcome
      }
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
      const { response, outcome } = await fetchAfresh(url, key, init, started)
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
    boardStarted = clock.now()
    gaveUp = false
    return taken
  }

  return { fetch: networkFetch, takeOutcomes }
}
