/**
 * Deleted-issue notices tests (worker/reportHook.js)
 *
 * The webhook can delete saved games, so these check that only a notice
 * signed with the shared secret is acted on, and that only a deleted
 * issue's saved game is deleted.
 *
 * @vitest-environment node
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { handleReportHook, isSignedBy, MAX_HOOK_BYTES } from '../../worker/reportHook.js'

const SECRET = 'webhook-secret'

/**
 * GitHub's signature for a notice: "sha256=" and the hex HMAC-SHA256.
 * @param {string} body - The notice
 * @param {string} [secret] - The secret it is signed with
 * @returns {Promise<string>}
 */
async function sign(body, secret = SECRET) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))
  return `sha256=${Buffer.from(mac).toString('hex')}`
}

/**
 * A notice from GitHub.
 * @param {Object} payload - What it says
 * @param {Object} [options]
 * @param {string} [options.event] - The kind of notice
 * @param {string} [options.secret] - The secret it is signed with
 * @returns {Promise<Request>}
 */
async function notice(payload, { event = 'issues', secret = SECRET } = {}) {
  const body = JSON.stringify(payload)
  return new Request('https://roaringsteel.com/api/github', {
    method: 'POST',
    body,
    headers: {
      'Content-Type': 'application/json',
      'X-GitHub-Event': event,
      'X-Hub-Signature-256': await sign(body, secret)
    }
  })
}

describe('isSignedBy', () => {
  it('should take a good signature and refuse any other', async () => {
    const body = new TextEncoder().encode('{"zen":"Keep it simple."}')
    const good = await sign('{"zen":"Keep it simple."}')
    expect(await isSignedBy(body, good, SECRET)).toBe(true)
    expect(await isSignedBy(body, good, 'another secret')).toBe(false)
    expect(
      await isSignedBy(
        body,
        good.replace(/.$/, (c) => (c === '0' ? '1' : '0')),
        SECRET
      )
    ).toBe(false)
    expect(await isSignedBy(body, null, SECRET)).toBe(false)
    expect(await isSignedBy(body, 'sha256=nothex', SECRET)).toBe(false)
  })
})

describe('handleReportHook', () => {
  let env

  beforeEach(() => {
    env = { SAVES: { delete: vi.fn(async () => {}) }, GITHUB_WEBHOOK_SECRET: SECRET }
  })

  it('should delete a deleted issue’s saved game', async () => {
    const response = await handleReportHook(
      await notice({ action: 'deleted', issue: { number: 312 } }),
      env
    )
    expect(response.status).toBe(204)
    expect(env.SAVES.delete).toHaveBeenCalledWith('312.json.gz')
  })

  it('should leave saved games alone for any other change', async () => {
    for (const action of ['opened', 'closed', 'edited', 'transferred']) {
      const response = await handleReportHook(await notice({ action, issue: { number: 312 } }), env)
      expect(response.status).toBe(204)
    }
    const ping = await handleReportHook(await notice({ zen: 'Hi' }, { event: 'ping' }), env)
    expect(ping.status).toBe(204)
    expect(env.SAVES.delete).not.toHaveBeenCalled()
  })

  it('should refuse a notice not signed with the secret', async () => {
    const response = await handleReportHook(
      await notice({ action: 'deleted', issue: { number: 312 } }, { secret: 'guess' }),
      env
    )
    expect(response.status).toBe(401)
    expect(env.SAVES.delete).not.toHaveBeenCalled()
  })

  it('should refuse a signed deletion with no issue number', async () => {
    const response = await handleReportHook(
      await notice({ action: 'deleted', issue: { number: '../312' } }),
      env
    )
    expect(response.status).toBe(400)
    expect(env.SAVES.delete).not.toHaveBeenCalled()
  })

  it('should answer 503 until its secret is set, and refuse what is too big', async () => {
    delete env.GITHUB_WEBHOOK_SECRET
    expect((await handleReportHook(await notice({}), env)).status).toBe(503)

    env.GITHUB_WEBHOOK_SECRET = SECRET
    const big = new Request('https://roaringsteel.com/api/github', {
      method: 'POST',
      body: 'x',
      headers: { 'Content-Length': String(MAX_HOOK_BYTES + 1) }
    })
    expect((await handleReportHook(big, env)).status).toBe(413)
  })
})
