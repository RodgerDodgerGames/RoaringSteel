/**
 * Player reports tests (playerReports.js)
 *
 * What the feedback form sends, that a game is attached only to a bug
 * report and only when the player asks, and what the player is told for
 * each of the Worker's answers.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { gunzipSync } from 'node:zlib'
import {
  FAILURE_MESSAGES,
  OFFLINE_MESSAGE,
  gzipText,
  reportOutcome,
  turnstileSiteKey,
  usePlayerReports
} from '@/composables/playerReports'
import { REPORT_PATH, TEST_TURNSTILE_SITE_KEY, TURNSTILE_SITE_KEY } from '@/config/reports'
import { useGameStore } from '@/stores/game'
import { useGridStore } from '@/stores/grid'
import { version } from '../../package.json'

// The save itself is the persistence code's business, tested there; here,
// only that it is the one attached
vi.mock('@/composables/useGamePersistence', () => ({
  useGamePersistence: () => ({
    serializeGameState: (name, options) => ({ name, withGrid: options.withGrid, turn: 7 })
  })
}))

const MINNESOTA = { type: 'Feature', properties: { STATE: '27', NAME: 'Minnesota' } }

describe('turnstileSiteKey', () => {
  it('should use the always-passing test widget on localhost only', () => {
    expect(turnstileSiteKey('localhost')).toBe(TEST_TURNSTILE_SITE_KEY)
    expect(turnstileSiteKey('127.0.0.1')).toBe(TEST_TURNSTILE_SITE_KEY)
    expect(turnstileSiteKey('roaringsteel.com')).toBe(TURNSTILE_SITE_KEY)
    expect(turnstileSiteKey('dev.roaringsteel.com')).toBe(TURNSTILE_SITE_KEY)
  })
})

describe('reportOutcome', () => {
  it('should give a filed report’s issue', () => {
    expect(reportOutcome(201, { number: 312, url: 'https://github.com/x/y/issues/312' })).toEqual({
      filed: true,
      number: 312,
      url: 'https://github.com/x/y/issues/312'
    })
  })

  it('should count a report held past the day’s cap as sent, with no issue', () => {
    expect(reportOutcome(202, { held: true })).toEqual({ filed: true })
  })

  it('should tell the player why a report was turned away', () => {
    for (const [error, message] of Object.entries(FAILURE_MESSAGES)) {
      expect(reportOutcome(400, { error })).toEqual({ filed: false, message })
    }
  })

  it('should fall back to a plain failure for anything else', () => {
    expect(reportOutcome(404, null)).toEqual({ filed: false, message: OFFLINE_MESSAGE })
    expect(reportOutcome(500, { error: 'toString' })).toEqual({
      filed: false,
      message: OFFLINE_MESSAGE
    })
    expect(reportOutcome(201, {}).filed).toBe(false)
  })
})

describe('gzipText', () => {
  it('should gzip text so it unzips to the same', async () => {
    const text = JSON.stringify({ towns: ['Duluth', 'Ely'], cash: 50 })
    const zipped = new Uint8Array(await (await gzipText(text)).arrayBuffer())
    expect([...zipped.slice(0, 2)]).toEqual([0x1f, 0x8b])
    expect(gunzipSync(zipped).toString()).toBe(text)
  })
})

describe('usePlayerReports', () => {
  let sent

  beforeEach(() => {
    sent = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        sent.push({ url, form: init.body })
        return Response.json(
          { number: 312, url: 'https://github.com/x/y/issues/312' },
          { status: 201 }
        )
      })
    )
  })

  afterEach(() => vi.unstubAllGlobals())

  /** Puts a game in play: a board and its grid */
  function startGame() {
    useGameStore().setRegion(MINNESOTA)
    useGridStore().grid = { cols: 1, rows: 1 }
  }

  const REPORT = Object.freeze({
    kind: 'bug',
    message: 'The train stopped.',
    email: '',
    attachGame: true,
    turnstileToken: 'token'
  })

  it('should send the report with what the game fills in', async () => {
    startGame()
    const outcome = await usePlayerReports().sendReport({ ...REPORT, kind: 'idea' })
    expect(outcome).toEqual({ filed: true, number: 312, url: 'https://github.com/x/y/issues/312' })
    expect(sent).toHaveLength(1)
    expect(sent[0].url).toBe(REPORT_PATH)
    const form = sent[0].form
    expect(form.get('kind')).toBe('idea')
    expect(form.get('message')).toBe('The train stopped.')
    expect(form.get('email')).toBe('')
    expect(form.get('version')).toBe(version)
    expect(form.get('browser')).toBe(navigator.userAgent)
    expect(form.get('board')).toBe('Minnesota')
    expect(form.get('turnstile')).toBe('token')
    // An idea never carries a game
    expect(form.get('save')).toBeNull()
  })

  it('should attach the game in play, grid and all, gzipped, to a bug report', async () => {
    startGame()
    const reports = usePlayerReports()
    expect(reports.canAttachGame()).toBe(true)
    await reports.sendReport(REPORT)
    const save = sent[0].form.get('save')
    const unzipped = gunzipSync(new Uint8Array(await save.arrayBuffer())).toString()
    expect(JSON.parse(unzipped)).toEqual({ name: 'Player report', withGrid: true, turn: 7 })
  })

  it('should not attach the game when the player says not to', async () => {
    startGame()
    await usePlayerReports().sendReport({ ...REPORT, attachGame: false })
    expect(sent[0].form.get('save')).toBeNull()
  })

  it('should send a bug report with no game when none is in play', async () => {
    const reports = usePlayerReports()
    expect(reports.canAttachGame()).toBe(false)
    await reports.sendReport(REPORT)
    expect(sent[0].form.get('save')).toBeNull()
    expect(sent[0].form.get('board')).toBe('')
  })

  it('should tell the player when the report could not be sent at all', async () => {
    fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const outcome = await usePlayerReports().sendReport(REPORT)
    expect(outcome).toEqual({ filed: false, message: OFFLINE_MESSAGE })
  })
})
