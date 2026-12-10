/**
 * The site's Worker (index.js)
 *
 * The site is static files (dist/, see wrangler.jsonc), served by Cloudflare
 * before this Worker is ever asked: a request reaches it only when no file
 * matches its address. The one address it answers is the anonymous game
 * stats endpoint (see stats.js); everything else is a plain 404, as it was
 * when the site had no Worker.
 *
 * @module worker/index
 */

import { STATS_PATH, handleStats } from './stats.js'

export default {
  /**
   * Answers a request no static file matched.
   * @param {Request} request - The request
   * @param {Object} env - The Worker's bindings (see wrangler.jsonc)
   * @returns {Promise<Response>|Response}
   */
  fetch(request, env) {
    if (new URL(request.url).pathname === STATS_PATH) return handleStats(request, env)
    return new Response(null, { status: 404 })
  }
}
