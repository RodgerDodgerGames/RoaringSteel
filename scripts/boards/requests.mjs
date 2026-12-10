/**
 * The Board Builder's Request Helpers (scripts/boards/requests.mjs)
 *
 * The builder loads this in place of the game's composables/utils.js (see
 * build-boards.mjs), so the game's setup code gets everything in it as it
 * is, but for its two request helpers.
 *
 * In a browser, `fetchWithTimeout` gives each request 10 to 30 seconds and
 * `fetchWithRetries` asks again a second later, up to three times: a
 * player wants their game set up soon, and asks a server for one board.
 * The builder asks for dozens of boards in a row with no deadline, and is
 * patient instead (#213): its network gives each try minutes, and leaves a
 * struggling server alone a while before asking again (see network.mjs).
 * The game's limits would cut that short, giving up on a request the
 * network is still waiting on and asking for it again on top. So here
 * each request goes to the network once, with no limit of its own; the
 * network's answer is the last word.
 *
 * @module scripts/boards/requests
 */

// Everything else the game's setup uses from utils.js, as it is. The two
// helpers below take the place of the game's own: a module's own exports
// come before those it passes on from another.
export * from '/src/composables/utils.js'

/**
 * The builder's `fetchWithTimeout`: the request as the network answers it,
 * with no time limit of its own (the network has one for each try).
 * Returns the same response-like object the game's does.
 * @param {string} url - Request URL
 * @param {Object} [options] - Standard fetch options. The game's own
 *   (`timeoutMs`) go along with them, and `fetch` ignores them.
 * @returns {Promise<{ok: boolean, status: number, statusText: string,
 *   json: function(): Promise<*>, text: function(): Promise<string>,
 *   blob: function(): Promise<Blob>}>}
 */
export async function fetchWithTimeout(url, options = {}) {
  const response = await fetch(url, options)
  return {
    ok: response.ok,
    status: response.status,
    statusText: response.statusText,
    json: () => response.json(),
    text: () => response.text(),
    blob: () => response.blob()
  }
}

/**
 * The builder's `fetchWithRetries`: one request, as the network answers it
 * after any tries of its own.
 * @param {string} url - Request URL
 * @param {Object} [options] - As for `fetchWithTimeout`, the game's
 *   `attempts` and `pauseMs` going along and being ignored too
 * @returns {Promise<Object>} The response
 */
export function fetchWithRetries(url, options = {}) {
  return fetchWithTimeout(url, options)
}
