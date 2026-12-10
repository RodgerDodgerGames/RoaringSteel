/**
 * The player reports endpoint (reports.js)
 *
 * The game's feedback form (src/components/dialogs/FeedbackDialog.vue)
 * posts each report here, at POST /api/report, and this files it as an
 * issue in the game's public GitHub repo. A bug report may carry the
 * player's game, which is kept in a private R2 bucket (bound as `SAVES`)
 * under the issue's number, `312.json.gz`: an issue can't hold a file.
 * `npm run report-game 312` downloads it, and deleting the issue deletes
 * it too (see reportHook.js).
 *
 * Anyone can post here, so a report goes through, in order:
 * - Its size, and each field's shape and length (`checkReport`). A saved
 *   game must be gzipped, as the game sends it, and only a bug report may
 *   carry one. It isn't opened: a save is megabytes of JSON, and reading it
 *   would take more of the Worker's time than the free plan gives.
 * - Turnstile: Cloudflare's check that the sender is a person, which the
 *   form runs before sending, and this asks Cloudflare to confirm.
 * - A limit of SENDER_LIMIT_PER_HOUR reports an hour from any one sender.
 *   Senders are told apart by their IP address, kept only as a keyed hash
 *   that no one can turn back into the address, and only for the hour.
 * - A cap of DAILY_CAP issues a day. Reports past it are kept in the
 *   reports database, unfiled and without their saved game, and the first
 *   one past it files a single issue saying so. `npm run report-game --
 *   --held` lists them.
 *
 * Everything the player typed goes into the issue as plain text (in code
 * formatting), so it can't mention anyone, link anywhere or show a picture.
 * The issue is public, as the form tells the player.
 *
 * The counts and held reports live in a D1 database bound as `REPORTS`
 * (see worker/report-migrations/). Two secrets, set with `npx wrangler
 * secret put`, make it work: TURNSTILE_SECRET, the Turnstile widget's
 * secret key, and GITHUB_TOKEN, a fine-grained token with Issues: Read and
 * write on the repo. Until both are set, every report is answered 503.
 *
 * @module worker/reports
 */

import { readLimited } from './requestBody.js'
// The rules the form checks too, from one place, so the two can't drift
// apart: the longest message, and what an email address looks like
import { EMAIL, MAX_MESSAGE_CHARS } from '../src/config/reports.js'

export { MAX_MESSAGE_CHARS }

/** The path the game posts reports to */
export const REPORT_PATH = '/api/report'

/** The repo reports are filed in, as "owner/name" */
export const REPORTS_REPO = 'RodgerDodgerGames/RoaringSteel'

/** The public site; a report sent from anywhere else is labeled `preview` */
export const PUBLIC_SITE = 'roaringsteel.com'

/**
 * The kinds of report the form offers: the word the issue's title starts
 * with, and the label it gets besides `player report` (null for none)
 */
export const KINDS = Object.freeze({
  bug: { title: 'Bug', label: 'bug' },
  idea: { title: 'Idea', label: 'enhancement' },
  other: { title: 'Other', label: null }
})

/** The label on every issue a report files */
export const REPORT_LABEL = 'player report'

/** The label added to issues filed from anywhere but the public site */
export const PREVIEW_LABEL = 'preview'

/** The longest email address there can be (RFC 5321) */
const MAX_EMAIL_CHARS = 254

/** The longest browser description (user agent) kept; longer ones are cut */
const MAX_BROWSER_CHARS = 400

/** The longest board name taken */
const MAX_BOARD_CHARS = 80

/**
 * The largest saved game taken, gzipped, in bytes. A game on a one-state
 * board is 1 to 1.5 MB.
 */
export const MAX_SAVE_BYTES = 10 * 1024 * 1024

/** The largest request taken: a saved game and the rest of the form */
export const MAX_REQUEST_BYTES = MAX_SAVE_BYTES + 64 * 1024

/** The most reports one sender may send in an hour */
export const SENDER_LIMIT_PER_HOUR = 5

/** The most issues filed in a day (UTC); later reports are held */
export const DAILY_CAP = 50

/** A version of the game, as the game reports it: "0.7.0" or "0.7.0+ed7af95" */
const VERSION = /^[0-9A-Za-z.+-]{1,40}$/

/** Control characters, all of them */
const CONTROL = /\p{Cc}/gu

/** Control characters other than a line break or a tab */
const CONTROL_BUT_LINES = /[^\P{Cc}\n\t]/gu

/** The first two bytes of every gzip file */
const GZIP_MAGIC = [0x1f, 0x8b]

/** Cloudflare's address for confirming a Turnstile check */
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'

/** GitHub's API, where the issues are filed */
const GITHUB_API = 'https://api.github.com'

/**
 * The name of the file a report's saved game is kept under in the bucket.
 * @param {number} issueNumber - The issue the report was filed as
 * @returns {string} Such as "312.json.gz"
 */
export function saveKey(issueNumber) {
  return `${issueNumber}.json.gz`
}

/**
 * A field of the form as one line of plain text: control characters (line
 * breaks among them) dropped and spaces round it trimmed.
 * @param {*} value - What was sent
 * @returns {string} The text, or '' if it isn't text
 */
function oneLine(value) {
  return typeof value === 'string' ? value.replace(CONTROL, '').trim() : ''
}

/**
 * Checks a report's fields, and tidies them.
 * @param {Object} fields - The form's text fields
 * @param {string} fields.kind - A key of KINDS
 * @param {string} fields.message - What the player wrote
 * @param {string} [fields.email] - Where to reply, if anywhere
 * @param {string} fields.version - The version of the game sending it
 * @param {string} [fields.browser] - The browser's description (user agent)
 * @param {string} [fields.board] - The board in play, if a game is
 * @returns {Object|null} The report, its blank fields as null, or null if it
 *   is not one the form could have sent
 */
export function checkReport({ kind, message, email, version, browser, board }) {
  if (typeof kind !== 'string' || !Object.hasOwn(KINDS, kind)) return null

  if (typeof message !== 'string') return null
  const text = message.replace(/\r\n?/g, '\n').replace(CONTROL_BUT_LINES, '').trim()
  if (text.length === 0 || text.length > MAX_MESSAGE_CHARS) return null

  const replyTo = oneLine(email)
  if (replyTo && (replyTo.length > MAX_EMAIL_CHARS || !EMAIL.test(replyTo))) return null

  if (typeof version !== 'string' || !VERSION.test(version)) return null

  const boardName = oneLine(board)
  if (boardName.length > MAX_BOARD_CHARS) return null

  return {
    kind,
    message: text,
    email: replyTo || null,
    version,
    browser: oneLine(browser).slice(0, MAX_BROWSER_CHARS) || null,
    board: boardName || null
  }
}

/**
 * Whether a saved game is one the game could have sent: gzipped, and
 * neither empty nor too big.
 * @param {Uint8Array} bytes - The file
 * @returns {boolean}
 */
export function isSavedGame(bytes) {
  return (
    bytes.byteLength > GZIP_MAGIC.length &&
    bytes.byteLength <= MAX_SAVE_BYTES &&
    GZIP_MAGIC.every((byte, index) => bytes[index] === byte)
  )
}

/**
 * The longest run of backticks in some text, so that code formatting round
 * it can use a longer one, and nothing in the text can end it early.
 * @param {string} text - The text
 * @returns {number}
 */
function longestBacktickRun(text) {
  return Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
}

/**
 * Text as inline code in Markdown, shown exactly as written.
 * @param {string} text - One line of text
 * @returns {string}
 */
export function codeSpan(text) {
  const ticks = '`'.repeat(longestBacktickRun(text) + 1)
  // A space inside the ticks, which GitHub drops, keeps a backtick at
  // either end of the text from joining them
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return `${ticks}${pad}${text}${pad}${ticks}`
}

/**
 * Text as a block of code in Markdown, shown exactly as written.
 * @param {string} text - The text, any number of lines
 * @returns {string}
 */
export function codeBlock(text) {
  const fence = '`'.repeat(Math.max(3, longestBacktickRun(text) + 1))
  return `${fence}text\n${text}\n${fence}`
}

/**
 * The issue's title: the kind of report and the start of the message's
 * first line.
 * @param {Object} report - A report from `checkReport`
 * @returns {string}
 */
export function issueTitle({ kind, message }) {
  // By characters, not UTF-16 units, so an emoji at the cut isn't split in two
  const firstLine = [...message.split('\n')[0].trim()]
  const start =
    firstLine.length > 70 ? `${firstLine.slice(0, 69).join('').trimEnd()}…` : firstLine.join('')
  return `${KINDS[kind].title}: ${start}`
}

/**
 * The issue's text: the player's message, then what the game filled in.
 * @param {Object} report - A report from `checkReport`
 * @param {Object} where
 * @param {string} where.site - The site it was sent from (its hostname)
 * @param {boolean} where.hasSave - Whether a saved game came with it
 * @returns {string} Markdown
 */
export function issueBody(report, { site, hasSave }) {
  const kindName = KINDS[report.kind].title.toLowerCase()
  return [
    `A **${kindName}** report sent from the game's feedback form.`,
    '',
    codeBlock(report.message),
    '',
    `- **Version:** ${codeSpan(report.version)}`,
    `- **Board:** ${report.board ? codeSpan(report.board) : 'no game in play'}`,
    `- **Browser:** ${report.browser ? codeSpan(report.browser) : 'not given'}`,
    `- **Site:** ${codeSpan(site)}`,
    `- **Reply to:** ${report.email ? codeSpan(report.email) : 'no email given'}`,
    `- **Saved game:** ${
      hasSave ? "attached; download it with `npm run report-game` and this issue's number" : 'none'
    }`
  ].join('\n')
}

/**
 * The labels an issue gets.
 * @param {string} kind - A key of KINDS
 * @param {boolean} preview - Whether it was sent from anywhere but the public site
 * @returns {Array<string>}
 */
export function issueLabels(kind, preview) {
  return [REPORT_LABEL, KINDS[kind].label, preview ? PREVIEW_LABEL : null].filter(Boolean)
}

/**
 * The issue filed when the day's cap is first passed.
 * @param {string} day - The day, "YYYY-MM-DD" (UTC)
 * @param {boolean} preview - Whether this is the preview site
 * @returns {{title: string, body: string}}
 */
export function capIssue(day, preview) {
  const held = preview ? 'npm run report-game -- --held --preview' : 'npm run report-game -- --held'
  return {
    title: `Daily report limit reached (${day})`,
    body: [
      `${DAILY_CAP} reports were filed today (${day}, UTC), the most allowed in a day.`,
      "Reports sent after that, until midnight UTC, are kept but not filed as issues, and their saved games aren't kept.",
      '',
      'To read them:',
      '',
      '```sh',
      held,
      '```'
    ].join('\n')
  }
}

/**
 * A JSON answer for the form.
 * @param {number} status - The HTTP status
 * @param {Object} body - What to tell the form
 * @returns {Response}
 */
function answer(status, body) {
  return Response.json(body, { status })
}

/**
 * Asks Cloudflare whether a Turnstile check passed. Each pass is good for
 * one report, within five minutes.
 * @param {string} token - The token the form's Turnstile check gave
 * @param {string} secret - The widget's secret key
 * @param {string|null} ip - The sender's IP address, which Cloudflare
 *   compares with the one that took the check
 * @returns {Promise<boolean>} False if it failed, or Cloudflare couldn't be asked
 */
export async function passedTurnstile(token, secret, ip) {
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) return false
  const form = new FormData()
  form.append('secret', secret)
  form.append('response', token)
  if (ip) form.append('remoteip', ip)
  try {
    const response = await fetch(TURNSTILE_VERIFY_URL, { method: 'POST', body: form })
    const outcome = await response.json()
    return outcome.success === true
  } catch (e) {
    console.error('Could not confirm a Turnstile check:', e.message)
    return false
  }
}

/**
 * Stands in for a sender's IP address in the counts: a hash of it keyed by
 * a secret only the Worker knows (the Turnstile secret key), so that the
 * counts can't be turned back into addresses, not even by trying every
 * address there is. The hour is part of it, so one sender's hours can't be
 * strung together either.
 * @param {string} ip - The sender's IP address
 * @param {string} hour - The hour, "YYYY-MM-DDTHH" (UTC)
 * @param {string} secret - The key
 * @returns {Promise<string>} 32 hex digits
 */
export async function senderKey(ip, hour, secret) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(`${ip}|${hour}`))
  return [...new Uint8Array(mac).slice(0, 16)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

/** Adds one to a count, starting it at 1, and says what it is now */
const COUNT =
  'INSERT INTO report_counts (key, count, expires) VALUES (?, 1, ?) ' +
  'ON CONFLICT(key) DO UPDATE SET count = count + 1 RETURNING count'

/** Takes one back off a count, for a report that wasn't filed after all */
const UNCOUNT = 'UPDATE report_counts SET count = count - 1 WHERE key = ?'

/** Clears counts whose hour or day is over */
const CLEAR_COUNTS = 'DELETE FROM report_counts WHERE expires <= ?'

/** Keeps a report past the day's cap */
const HOLD =
  'INSERT INTO held_reports (id, day, kind, message, email, version, browser, board) ' +
  'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'

/**
 * The keys a report is counted under in the database, and when each
 * count is over: its sender's hour, and the day (both UTC).
 * @param {string} sender - The sender's key (see `senderKey`)
 * @param {Date} now - The time it arrived
 * @returns {{sender: {key: string, expires: string}, day: {key: string, expires: string}}}
 */
export function countKeys(sender, now) {
  const hourEnd = new Date(now)
  hourEnd.setUTCMinutes(60, 0, 0)
  const dayEnd = new Date(now)
  dayEnd.setUTCHours(24, 0, 0, 0)
  return {
    sender: { key: `sender:${sender}`, expires: hourEnd.toISOString() },
    day: { key: `day:${now.toISOString().slice(0, 10)}`, expires: dayEnd.toISOString() }
  }
}

/**
 * Adds a report to a count, and says what the count is now. The first
 * count of each report also clears the counts that are over, in the same
 * trip to the database.
 * @param {Object} db - The reports database
 * @param {{key: string, expires: string}} count - Which count (see `countKeys`)
 * @param {Date} [clearBefore] - Clear counts over by this time, too
 * @returns {Promise<number>} The count, this report included
 */
async function addToCount(db, { key, expires }, clearBefore) {
  const add = db.prepare(COUNT).bind(key, expires)
  if (!clearBefore) return (await add.run()).results[0].count
  const [, added] = await db.batch([db.prepare(CLEAR_COUNTS).bind(clearBefore.toISOString()), add])
  return added.results[0].count
}

/**
 * Takes a report back off its counts, when GitHub wouldn't file it: the
 * player is told to try again, and the try shouldn't cost them, or the
 * day, a report.
 * @param {Object} db - The reports database
 * @param {Array<{key: string}>} counts - The counts to take it off
 * @returns {Promise<void>}
 */
async function takeOffCounts(db, counts) {
  await db.batch(counts.map(({ key }) => db.prepare(UNCOUNT).bind(key)))
}

/**
 * Asks GitHub's API for something, as the reports' token.
 * @param {string} path - The address below the repo, such as "/issues"
 * @param {Object} body - What to send, as JSON
 * @param {string} token - The GitHub token
 * @returns {Promise<Response|null>} GitHub's answer, or null if GitHub
 *   couldn't be reached
 */
function github(path, body, token) {
  return fetch(`${GITHUB_API}/repos/${REPORTS_REPO}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      // GitHub turns away requests that don't name what sent them
      'User-Agent': 'roaring-steel-reports'
    },
    body: JSON.stringify(body)
  }).catch((e) => {
    console.error('Could not reach GitHub:', e.message)
    return null
  })
}

/**
 * Answers a report from the game's feedback form.
 *
 * - 201 `{number, url}`: filed as that issue.
 * - 202 `{held: true}`: past the day's cap, so kept but not filed.
 * - 400 `{error: 'bad-report'}`: not a report the form could have sent.
 * - 403 `{error: 'turnstile'}`: the Turnstile check didn't pass; or (no
 *   body) posted from another website.
 * - 405: not a POST.
 * - 413 `{error: 'too-big'}`: too big.
 * - 429 `{error: 'too-many'}`: this sender has sent enough for the hour.
 * - 502 `{error: 'github'}`: GitHub wouldn't file it.
 * - 503 `{error: 'not-set-up'}`: the secrets aren't set.
 *
 * Nothing the player wrote is logged, only what went wrong.
 *
 * @param {Request} request - The request, a multipart form
 * @param {Object} env - The Worker's bindings: REPORTS (database), SAVES
 *   (bucket), TURNSTILE_SECRET and GITHUB_TOKEN
 * @param {Date} [now] - The time it arrived (for tests)
 * @returns {Promise<Response>}
 */
export async function handleReport(request, env, now = new Date()) {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } })
  }
  const url = new URL(request.url)
  const origin = request.headers.get('Origin')
  if (origin !== null && origin !== url.origin) return new Response(null, { status: 403 })
  if (!env.TURNSTILE_SECRET || !env.GITHUB_TOKEN) return answer(503, { error: 'not-set-up' })

  const body = await readLimited(request, MAX_REQUEST_BYTES)
  if (body === null) return answer(413, { error: 'too-big' })
  let form
  try {
    // Parsed from the bytes already read, so it can't be made to read more
    form = await new Response(body, {
      headers: { 'Content-Type': request.headers.get('Content-Type') ?? '' }
    }).formData()
  } catch {
    return answer(400, { error: 'bad-report' })
  }

  const report = checkReport({
    kind: form.get('kind'),
    message: form.get('message'),
    email: form.get('email'),
    version: form.get('version'),
    browser: form.get('browser'),
    board: form.get('board')
  })
  if (!report) return answer(400, { error: 'bad-report' })

  // A saved game comes as a file, and only with a bug report
  const saveFile = form.get('save')
  let save = null
  if (saveFile !== null) {
    if (typeof saveFile === 'string' || report.kind !== 'bug') {
      return answer(400, { error: 'bad-report' })
    }
    save = new Uint8Array(await saveFile.arrayBuffer())
    if (!isSavedGame(save)) return answer(400, { error: 'bad-report' })
  }

  const ip = request.headers.get('CF-Connecting-IP')
  if (!(await passedTurnstile(form.get('turnstile'), env.TURNSTILE_SECRET, ip))) {
    return answer(403, { error: 'turnstile' })
  }

  const day = now.toISOString().slice(0, 10)
  const hour = now.toISOString().slice(0, 13)
  const sender = await senderKey(ip ?? 'unknown', hour, env.TURNSTILE_SECRET)
  const counts = countKeys(sender, now)
  // The sender's hour first: a report turned away for it doesn't count
  // against the day, so one busy sender can't use up everyone's cap
  if ((await addToCount(env.REPORTS, counts.sender, now)) > SENDER_LIMIT_PER_HOUR) {
    return answer(429, { error: 'too-many' })
  }
  const dayCount = await addToCount(env.REPORTS, counts.day)

  const preview = url.hostname !== PUBLIC_SITE

  if (dayCount > DAILY_CAP) {
    const { kind, message, email, version, browser, board } = report
    await env.REPORTS.prepare(HOLD)
      .bind(crypto.randomUUID(), day, kind, message, email, version, browser, board)
      .run()
    // The first report past the cap says so, once
    if (dayCount === DAILY_CAP + 1) {
      const response = await github(
        '/issues',
        { ...capIssue(day, preview), labels: issueLabels('other', preview) },
        env.GITHUB_TOKEN
      )
      if (!response?.ok) console.error('GitHub would not file the cap issue:', response?.status)
    }
    return answer(202, { held: true })
  }

  const filed = await github(
    '/issues',
    {
      title: issueTitle(report),
      body: issueBody(report, { site: url.host, hasSave: save !== null }),
      labels: issueLabels(report.kind, preview)
    },
    env.GITHUB_TOKEN
  )
  if (!filed?.ok) {
    if (filed) console.error('GitHub would not file a report:', filed.status)
    await takeOffCounts(env.REPORTS, [counts.sender, counts.day])
    return answer(502, { error: 'github' })
  }
  const issue = await filed.json()

  if (save) {
    try {
      await env.SAVES.put(saveKey(issue.number), save, {
        httpMetadata: { contentType: 'application/gzip' }
      })
    } catch (e) {
      // The report is filed all the same; the issue says its game is missing
      console.error("Could not keep a report's saved game:", e.message)
      await github(
        `/issues/${issue.number}/comments`,
        {
          body: "The saved game sent with this report couldn't be stored, so there is none to download."
        },
        env.GITHUB_TOKEN
      )
    }
  }

  return answer(201, { number: issue.number, url: issue.html_url })
}
