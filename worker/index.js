/**
 * The site's Worker (index.js)
 *
 * The site is static files (dist/, see wrangler.jsonc), served by Cloudflare
 * before this Worker is ever asked: a request reaches it only when no file
 * matches its address. It answers three addresses:
 * - /api/stats: the anonymous game stats (see stats.js)
 * - /api/report: the feedback form's reports (see reports.js)
 * - /api/github: GitHub's notices of deleted issues (see reportHook.js)
 *
 * Everything else is a plain 404, as it was when the site had no Worker.
 *
 * @module worker/index
 */

import { STATS_PATH, handleStats } from './stats.js'
import { REPORT_PATH, handleReport } from './reports.js'
import { HOOK_PATH, handleReportHook } from './reportHook.js'

/** Each address the Worker answers, and what answers it */
const HANDLERS = {
  [STATS_PATH]: handleStats,
  [REPORT_PATH]: handleReport,
  [HOOK_PATH]: handleReportHook
}

export default {
  /**
   * Answers a request no static file matched.
   * @param {Request} request - The request
   * @param {Object} env - The Worker's bindings (see wrangler.jsonc)
   * @returns {Promise<Response>|Response}
   */
  fetch(request, env) {
    const handler = HANDLERS[new URL(request.url).pathname]
    return handler ? handler(request, env) : new Response(null, { status: 404 })
  }
}
