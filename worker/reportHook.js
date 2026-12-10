/**
 * GitHub's notices about deleted issues (reportHook.js)
 *
 * A player report's saved game is kept in the SAVES bucket under its
 * issue's number (see reports.js). So that deleting a junk report on
 * GitHub deletes its saved game too, the repo has a webhook: GitHub posts
 * a notice here, at POST /api/github, whenever an issue changes, and when
 * the change is a deletion this deletes that issue's saved game, if it has
 * one. Every other notice is thanked and ignored.
 *
 * GitHub signs each notice with a secret shared with the webhook
 * (GITHUB_WEBHOOK_SECRET, set with `npx wrangler secret put`), and a
 * notice without a good signature is turned away, so no one else can
 * delete saved games. Until the secret is set, every notice is answered
 * 503. The webhook is set on the repo for issue events, pointed at each
 * site's HOOK_PATH, with content type JSON and the same secret.
 *
 * GitHub doesn't send a notice again if one fails. One that did (the repo's
 * webhook settings list each delivery) can be sent again from there, or the
 * saved game deleted by hand:
 * `npx wrangler r2 object delete roaring-steel-report-games/312.json.gz --remote`.
 *
 * @module worker/reportHook
 */

import { readLimited } from './requestBody.js'
import { saveKey } from './reports.js'

/** The path GitHub posts its notices to */
export const HOOK_PATH = '/api/github'

/** The largest notice taken, in bytes. An issue's is tens of kilobytes. */
export const MAX_HOOK_BYTES = 1024 * 1024

/**
 * Whether a notice is signed with the shared secret. GitHub's signature is
 * "sha256=" and the hex HMAC-SHA256 of the body. It is checked by
 * `crypto.subtle.verify`, which takes the same time however close a wrong
 * signature comes, so it can't be guessed a digit at a time.
 * @param {Uint8Array} body - The notice, as sent
 * @param {string|null} signature - Its X-Hub-Signature-256 header
 * @param {string} secret - The webhook's secret
 * @returns {Promise<boolean>}
 */
export async function isSignedBy(body, signature, secret) {
  const hex = /^sha256=([0-9a-f]{64})$/.exec(signature ?? '')?.[1]
  if (!hex) return false
  const bytes = new Uint8Array(hex.match(/../g).map((pair) => parseInt(pair, 16)))
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  )
  return crypto.subtle.verify('HMAC', key, bytes, body)
}

/**
 * Answers a notice from GitHub.
 *
 * - 204: taken (a deleted issue's saved game deleted, or nothing to do).
 * - 400: signed, but not a notice GitHub would send.
 * - 401: not signed with the shared secret.
 * - 405: not a POST.
 * - 413: too big.
 * - 503: the secret isn't set.
 *
 * @param {Request} request - The request
 * @param {Object} env - The Worker's bindings: SAVES (bucket) and GITHUB_WEBHOOK_SECRET
 * @returns {Promise<Response>}
 */
export async function handleReportHook(request, env) {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } })
  }
  if (!env.GITHUB_WEBHOOK_SECRET) return new Response(null, { status: 503 })

  const body = await readLimited(request, MAX_HOOK_BYTES)
  if (body === null) return new Response(null, { status: 413 })
  const signature = request.headers.get('X-Hub-Signature-256')
  if (!(await isSignedBy(body, signature, env.GITHUB_WEBHOOK_SECRET))) {
    return new Response(null, { status: 401 })
  }

  if (request.headers.get('X-GitHub-Event') !== 'issues') return new Response(null, { status: 204 })
  let notice
  try {
    notice = JSON.parse(new TextDecoder().decode(body))
  } catch {
    return new Response(null, { status: 400 })
  }
  if (notice?.action === 'deleted') {
    const number = notice.issue?.number
    if (!Number.isInteger(number) || number < 1) return new Response(null, { status: 400 })
    // Deleting a file that isn't there (a report with no saved game, or
    // not a report at all) does nothing
    await env.SAVES.delete(saveKey(number))
  }
  return new Response(null, { status: 204 })
}
