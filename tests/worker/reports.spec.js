/**
 * Player reports endpoint tests (worker/reports.js)
 *
 * The endpoint is open to anyone and writes to a public repo, so these
 * check what it files and what it turns away: the form's fields, the saved
 * game, the Turnstile check, the hourly and daily limits, and that what a
 * player typed can't escape its code formatting in the issue.
 *
 * The database, bucket, Turnstile and GitHub are stood in for: the
 * database by a few lines that do what the endpoint's three statements do,
 * and Turnstile and GitHub by a stand-in `fetch`.
 *
 * Run in Node, like the stats tests, so a request can carry an Origin header.
 *
 * @vitest-environment node
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  checkReport,
  isSavedGame,
  codeSpan,
  codeBlock,
  issueTitle,
  issueBody,
  issueLabels,
  capIssue,
  senderKey,
  handleReport,
  saveKey,
  DAILY_CAP,
  MAX_MESSAGE_CHARS,
  MAX_REQUEST_BYTES,
  MAX_SAVE_BYTES,
  REPORTS_REPO,
  SENDER_LIMIT_PER_HOUR
} from '../../worker/reports.js'

/** The fields of a bug report, as the form sends them */
const FIELDS = Object.freeze({
  kind: 'bug',
  message: 'The train stopped at Duluth\nand never moved again.',
  email: 'player@example.com',
  version: '0.7.0+ed7af95',
  browser: 'Mozilla/5.0 (Macintosh) Firefox/140.0',
  board: 'Minnesota'
})

/** A gzipped saved game: gzip's two bytes, then anything */
const SAVE = new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3, 4])

const NOW = new Date('2026-12-10T14:25:00Z')

describe('checkReport', () => {
  it('should take a report and tidy its fields', () => {
    expect(
      checkReport({
        ...FIELDS,
        message: '  Line one\r\nline two\u0007  ',
        email: ' player@example.com ',
        board: ' Minnesota\u0000 '
      })
    ).toEqual({
      kind: 'bug',
      message: 'Line one\nline two',
      email: 'player@example.com',
      version: '0.7.0+ed7af95',
      browser: 'Mozilla/5.0 (Macintosh) Firefox/140.0',
      board: 'Minnesota'
    })
  })

  it('should take blank optional fields as null', () => {
    expect(checkReport({ ...FIELDS, email: '', browser: undefined, board: '  ' })).toMatchObject({
      email: null,
      browser: null,
      board: null
    })
  })

  it('should cut a long browser description rather than refuse it', () => {
    expect(checkReport({ ...FIELDS, browser: 'x'.repeat(1000) }).browser).toHaveLength(400)
  })

  it.each([
    ['an unknown kind', { kind: 'praise' }],
    ['a kind inherited from Object', { kind: 'toString' }],
    ['no message', { message: '   ' }],
    ['a message too long', { message: 'x'.repeat(MAX_MESSAGE_CHARS + 1) }],
    ['a message that is not text', { message: 42 }],
    ['an email that is not one', { email: 'not an email' }],
    ['no version', { version: undefined }],
    ['a version with spaces', { version: '0.7.0 beta' }],
    ['a board name too long', { board: 'x'.repeat(81) }]
  ])('should refuse %s', (_, change) => {
    expect(checkReport({ ...FIELDS, ...change })).toBeNull()
  })
})

describe('isSavedGame', () => {
  it('should take a gzipped file', () => {
    expect(isSavedGame(SAVE)).toBe(true)
  })

  it('should refuse a file that is not gzipped', () => {
    expect(isSavedGame(new TextEncoder().encode('{"version":"5.0.0"}'))).toBe(false)
  })

  it('should refuse an empty file, and one too big', () => {
    expect(isSavedGame(new Uint8Array(0))).toBe(false)
    const big = new Uint8Array(MAX_SAVE_BYTES + 1)
    big.set([0x1f, 0x8b])
    expect(isSavedGame(big)).toBe(false)
  })
})

describe('code formatting', () => {
  it('should fence a span with more backticks than the text holds', () => {
    expect(codeSpan('plain')).toBe('`plain`')
    expect(codeSpan('a ``b`` c')).toBe('```a ``b`` c```')
    expect(codeSpan('`edge`')).toBe('`` `edge` ``')
  })

  it('should fence a block that the text inside cannot close', () => {
    const text = 'before\n```\n@someone ![x](https://example.com/x.png)\n```\nafter'
    const block = codeBlock(text)
    expect(block.startsWith('````text\n')).toBe(true)
    expect(block.endsWith('\n````')).toBe(true)
    expect(block).toContain(text)
  })
})

describe('issueTitle', () => {
  it('should be the kind and the message’s first line', () => {
    expect(issueTitle(checkReport(FIELDS))).toBe('Bug: The train stopped at Duluth')
  })

  it('should cut a long first line short', () => {
    const title = issueTitle(checkReport({ ...FIELDS, kind: 'idea', message: 'word '.repeat(40) }))
    expect(title.startsWith('Idea: word word')).toBe(true)
    expect(title.endsWith('…')).toBe(true)
    expect(title.length).toBeLessThanOrEqual('Idea: '.length + 70)
  })

  it('should not split an emoji where it cuts', () => {
    // 68 letters, then emoji, each two UTF-16 units, across the cut
    const title = issueTitle(checkReport({ ...FIELDS, message: `${'a'.repeat(68)}🚂🚂🚂🚂` }))
    expect(title).toBe(`Bug: ${'a'.repeat(68)}🚂…`)
    expect(title.isWellFormed()).toBe(true)
  })
})

describe('issueBody', () => {
  it('should hold the message and what the game filled in, as plain text', () => {
    const body = issueBody(checkReport(FIELDS), { site: 'roaringsteel.com', hasSave: true })
    expect(body).toContain('```text\nThe train stopped at Duluth\nand never moved again.\n```')
    expect(body).toContain('**Version:** `0.7.0+ed7af95`')
    expect(body).toContain('**Board:** `Minnesota`')
    expect(body).toContain('**Reply to:** `player@example.com`')
    expect(body).toContain('**Saved game:** attached')
  })

  it('should say what was left blank', () => {
    const body = issueBody(checkReport({ ...FIELDS, email: '', board: '' }), {
      site: 'roaringsteel.com',
      hasSave: false
    })
    expect(body).toContain('**Board:** no game in play')
    expect(body).toContain('**Reply to:** no email given')
    expect(body).toContain('**Saved game:** none')
  })
})

describe('issueLabels', () => {
  it('should label each kind, and the preview site’s reports', () => {
    expect(issueLabels('bug', false)).toEqual(['player report', 'bug'])
    expect(issueLabels('idea', true)).toEqual(['player report', 'enhancement', 'preview'])
    expect(issueLabels('other', false)).toEqual(['player report'])
  })
})

describe('senderKey', () => {
  it('should not hold the address, and should change with the hour', async () => {
    const key = await senderKey('203.0.113.9', '2026-12-10T14', 'secret')
    expect(key).toMatch(/^[0-9a-f]{32}$/)
    expect(key).not.toContain('203')
    expect(await senderKey('203.0.113.9', '2026-12-10T14', 'secret')).toBe(key)
    expect(await senderKey('203.0.113.9', '2026-12-10T15', 'secret')).not.toBe(key)
    expect(await senderKey('203.0.113.9', '2026-12-10T14', 'other secret')).not.toBe(key)
  })
})

/**
 * A stand-in for the reports database: just what the endpoint's
 * statements do (count, take back, clear old counts, hold a report).
 */
function fakeDatabase() {
  const counts = new Map()
  const held = []
  const statement = (sql) => ({
    bind: (...values) => ({ sql, values, run: () => run(sql, values) })
  })
  function run(sql, values) {
    if (sql.startsWith('DELETE FROM report_counts')) {
      for (const [key, row] of counts) if (row.expires <= values[0]) counts.delete(key)
      return { results: [] }
    }
    if (sql.startsWith('INSERT INTO report_counts')) {
      const [key, expires] = values
      const row = counts.get(key) ?? { count: 0, expires }
      row.count += 1
      counts.set(key, row)
      return { results: [{ count: row.count }] }
    }
    if (sql.startsWith('UPDATE report_counts SET count = count - 1')) {
      const row = counts.get(values[0])
      if (row) row.count -= 1
      return { results: [] }
    }
    if (sql.startsWith('INSERT INTO held_reports')) {
      held.push(values)
      return { results: [] }
    }
    throw new Error(`Unexpected SQL: ${sql}`)
  }
  return {
    counts,
    held,
    prepare: statement,
    batch: async (statements) => statements.map((s) => s.run())
  }
}

/** A stand-in for the saved-games bucket */
function fakeBucket() {
  const files = new Map()
  return {
    files,
    put: vi.fn(async (key, bytes) => files.set(key, bytes)),
    delete: vi.fn(async (key) => files.delete(key))
  }
}

describe('handleReport', () => {
  let env
  let filed
  let turnstilePasses
  let githubWorks
  let nextIssue

  beforeEach(() => {
    env = {
      REPORTS: fakeDatabase(),
      SAVES: fakeBucket(),
      TURNSTILE_SECRET: 'turnstile-secret',
      GITHUB_TOKEN: 'github-token'
    }
    filed = []
    turnstilePasses = true
    githubWorks = true
    nextIssue = 312
    // Turnstile and GitHub
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        if (url.includes('turnstile')) {
          return Response.json({ success: turnstilePasses && init.body.get('response') === 'ok' })
        }
        if (!githubWorks) return new Response(null, { status: 500 })
        filed.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization })
        const number = nextIssue++
        return Response.json(
          { number, html_url: `https://github.com/${REPORTS_REPO}/issues/${number}` },
          { status: 201 }
        )
      })
    )
  })

  afterEach(() => vi.unstubAllGlobals())

  /**
   * A report from the form.
   * @param {Object} [options]
   * @param {Object} [options.fields] - Changes to the fields
   * @param {Uint8Array} [options.save] - A saved game to attach
   * @param {string} [options.site] - The site it is sent to
   * @param {string} [options.ip] - The sender's address
   * @param {Object} [options.headers] - More headers
   * @returns {Request}
   */
  function report({
    fields = {},
    save,
    site = 'roaringsteel.com',
    ip = '203.0.113.9',
    headers = {}
  } = {}) {
    const form = new FormData()
    for (const [name, value] of Object.entries({ ...FIELDS, turnstile: 'ok', ...fields })) {
      if (value !== undefined) form.append(name, value)
    }
    if (save) form.append('save', new File([save], 'save.json.gz'))
    return new Request(`https://${site}/api/report`, {
      method: 'POST',
      body: form,
      headers: { 'CF-Connecting-IP': ip, Origin: `https://${site}`, ...headers }
    })
  }

  it('should file a report as an issue, and keep its saved game under the issue’s number', async () => {
    const response = await handleReport(report({ save: SAVE }), env, NOW)
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({
      number: 312,
      url: `https://github.com/${REPORTS_REPO}/issues/312`
    })
    expect(filed).toHaveLength(1)
    expect(filed[0].url).toBe(`https://api.github.com/repos/${REPORTS_REPO}/issues`)
    expect(filed[0].auth).toBe('Bearer github-token')
    expect(filed[0].body).toMatchObject({
      title: 'Bug: The train stopped at Duluth',
      labels: ['player report', 'bug']
    })
    expect(filed[0].body.body).toContain('**Saved game:** attached')
    expect(env.SAVES.files.get(saveKey(312))).toEqual(SAVE)
  })

  it('should label a report from the preview site', async () => {
    await handleReport(report({ fields: { kind: 'idea' }, site: 'dev.roaringsteel.com' }), env, NOW)
    expect(filed[0].body.labels).toEqual(['player report', 'enhancement', 'preview'])
    expect(filed[0].body.body).toContain('**Site:** `dev.roaringsteel.com`')
  })

  it('should refuse a saved game with anything but a bug report', async () => {
    const response = await handleReport(report({ fields: { kind: 'idea' }, save: SAVE }), env, NOW)
    expect(response.status).toBe(400)
    expect(filed).toHaveLength(0)
  })

  it('should refuse a saved game that is not gzipped', async () => {
    const response = await handleReport(report({ save: new Uint8Array([1, 2, 3]) }), env, NOW)
    expect(response.status).toBe(400)
  })

  it('should refuse a report whose Turnstile check did not pass, before counting it', async () => {
    turnstilePasses = false
    const response = await handleReport(report(), env, NOW)
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'turnstile' })
    expect(filed).toHaveLength(0)
    expect(env.REPORTS.counts.size).toBe(0)
  })

  it('should refuse a report with no Turnstile check', async () => {
    const response = await handleReport(report({ fields: { turnstile: undefined } }), env, NOW)
    expect(response.status).toBe(403)
  })

  it(`should take ${SENDER_LIMIT_PER_HOUR} reports an hour from one sender`, async () => {
    for (let i = 0; i < SENDER_LIMIT_PER_HOUR; i++) {
      expect((await handleReport(report(), env, NOW)).status).toBe(201)
    }
    const tooMany = await handleReport(report(), env, NOW)
    expect(tooMany.status).toBe(429)
    expect(await tooMany.json()).toEqual({ error: 'too-many' })
    // Another sender, or the same one an hour on, is fine
    expect((await handleReport(report({ ip: '198.51.100.4' }), env, NOW)).status).toBe(201)
    const nextHour = new Date('2026-12-10T15:05:00Z')
    expect((await handleReport(report(), env, nextHour)).status).toBe(201)
    expect(filed).toHaveLength(SENDER_LIMIT_PER_HOUR + 2)
  })

  it('should keep no sender’s address, and clear their count once the hour is over', async () => {
    await handleReport(report(), env, NOW)
    const keys = [...env.REPORTS.counts.keys()]
    expect(keys.some((key) => key.includes('203.0.113.9'))).toBe(false)
    await handleReport(report({ ip: '198.51.100.4' }), env, new Date('2026-12-10T15:05:00Z'))
    // The first sender's hour is over, so only the new hour's sender and the day remain
    expect(env.REPORTS.counts.size).toBe(2)
  })

  it(`should hold reports past ${DAILY_CAP} a day, and say so in one issue`, async () => {
    for (let i = 0; i < DAILY_CAP; i++) {
      const response = await handleReport(report({ ip: `10.0.${i}.1` }), env, NOW)
      expect(response.status).toBe(201)
    }
    const first = await handleReport(report({ ip: '10.1.0.1', save: SAVE }), env, NOW)
    expect(first.status).toBe(202)
    expect(await first.json()).toEqual({ held: true })
    const second = await handleReport(report({ ip: '10.1.0.2' }), env, NOW)
    expect(second.status).toBe(202)

    // One cap issue, and no issue for either held report
    expect(filed).toHaveLength(DAILY_CAP + 1)
    expect(filed.at(-1).body.title).toBe('Daily report limit reached (2026-12-10)')
    expect(filed.at(-1).body.labels).toEqual(['player report'])
    // Both kept, without their saved games
    expect(env.REPORTS.held).toHaveLength(2)
    expect(env.REPORTS.held[0]).toEqual([
      expect.any(String),
      '2026-12-10',
      'bug',
      'The train stopped at Duluth\nand never moved again.',
      'player@example.com',
      '0.7.0+ed7af95',
      'Mozilla/5.0 (Macintosh) Firefox/140.0',
      'Minnesota'
    ])
    expect(env.SAVES.put).not.toHaveBeenCalled()

    // A new day files again
    const tomorrow = await handleReport(
      report({ ip: '10.2.0.1' }),
      env,
      new Date('2026-12-11T00:01:00Z')
    )
    expect(tomorrow.status).toBe(201)
  })

  it('should tell the preview site’s held reports apart in its cap issue', () => {
    expect(capIssue('2026-12-10', true).body).toContain('npm run report-game -- --held --preview')
    expect(capIssue('2026-12-10', false).body).not.toContain('--preview')
  })

  it('should say so when GitHub will not file a report', async () => {
    githubWorks = false
    const response = await handleReport(report({ save: SAVE }), env, NOW)
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: 'github' })
    expect(env.SAVES.put).not.toHaveBeenCalled()
  })

  it('should not count a report GitHub would not file, so trying again costs nothing', async () => {
    githubWorks = false
    for (let i = 0; i < SENDER_LIMIT_PER_HOUR + 2; i++) {
      expect((await handleReport(report(), env, NOW)).status).toBe(502)
    }
    expect([...env.REPORTS.counts.values()].map((row) => row.count)).toEqual([0, 0])
    githubWorks = true
    expect((await handleReport(report(), env, NOW)).status).toBe(201)
  })

  it('should say so when GitHub cannot be reached', async () => {
    fetch.mockImplementation(async (url) => {
      if (url.includes('turnstile')) return Response.json({ success: true })
      throw new TypeError('fetch failed')
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await handleReport(report(), env, NOW)
    expect(response.status).toBe(502)
  })

  it('should not count reports turned away for the hour against the day', async () => {
    // One sender, well past their hour's limit
    for (let i = 0; i < SENDER_LIMIT_PER_HOUR + 10; i++) await handleReport(report(), env, NOW)
    expect(env.REPORTS.counts.get('day:2026-12-10').count).toBe(SENDER_LIMIT_PER_HOUR)

    // Everyone else still gets the rest of the day's cap, and the cap
    // issue is still filed when it's passed
    for (let i = 0; i < DAILY_CAP - SENDER_LIMIT_PER_HOUR; i++) {
      expect((await handleReport(report({ ip: `10.0.${i}.1` }), env, NOW)).status).toBe(201)
    }
    expect((await handleReport(report({ ip: '10.1.0.1' }), env, NOW)).status).toBe(202)
    expect(filed.at(-1).body.title).toBe('Daily report limit reached (2026-12-10)')
  })

  it('should still file a report whose saved game could not be kept, and say so on it', async () => {
    env.SAVES.put.mockRejectedValueOnce(new Error('R2 is down'))
    const response = await handleReport(report({ save: SAVE }), env, NOW)
    expect(response.status).toBe(201)
    expect(filed[1].url).toBe(`https://api.github.com/repos/${REPORTS_REPO}/issues/312/comments`)
    expect(filed[1].body.body).toContain("couldn't be stored")
  })

  it('should answer 503 until its secrets are set', async () => {
    delete env.GITHUB_TOKEN
    const response = await handleReport(report(), env, NOW)
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'not-set-up' })
  })

  it('should refuse a request that is too big, by its length alone', async () => {
    const response = await handleReport(
      report({ headers: { 'Content-Length': String(MAX_REQUEST_BYTES + 1) } }),
      env,
      NOW
    )
    expect(response.status).toBe(413)
  })

  it('should refuse a report posted from another website', async () => {
    const response = await handleReport(
      report({ headers: { Origin: 'https://elsewhere.example' } }),
      env,
      NOW
    )
    expect(response.status).toBe(403)
  })

  it('should refuse anything but a form', async () => {
    const request = new Request('https://roaringsteel.com/api/report', {
      method: 'POST',
      body: JSON.stringify(FIELDS),
      headers: { 'Content-Type': 'application/json' }
    })
    expect((await handleReport(request, env, NOW)).status).toBe(400)
    const get = await handleReport(new Request('https://roaringsteel.com/api/report'), env, NOW)
    expect(get.status).toBe(405)
  })
})
