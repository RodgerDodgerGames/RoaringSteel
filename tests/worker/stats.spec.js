/**
 * Game stats endpoint tests (worker/stats.js)
 *
 * The endpoint is open to anyone, so these check that it keeps only events
 * the game could have sent, and only their fields, and answers each kind of
 * bad request as it should.
 *
 * Run in Node rather than the browser stand-in the other tests use: Node's
 * Request, like the Workers runtime's, lets a request carry an Origin
 * header, which a browser's (and happy-dom's) sets for itself and drops.
 *
 * @vitest-environment node
 */

import { describe, it, expect, vi } from 'vitest'
import { eventRow, handleStats, MAX_EVENT_BYTES, STATS_PATH } from '../../worker/stats.js'
import { version } from '../../package.json'

/** A game started on Minnesota by a person and two computer players */
const STARTED = Object.freeze({
  kind: 'started',
  version: '0.7.0',
  board: '27',
  boardName: 'Minnesota',
  prebuilt: true,
  people: 1,
  botKinds: { standard: 1, fast: 1 },
  settings: { requireMajorCityStart: false, limitTownBuilders: true }
})

/** That game, won by its Fast computer player */
const FINISHED = Object.freeze({
  ...STARTED,
  kind: 'finished',
  winner: 'bot',
  winnerBotKind: 'fast',
  rounds: 31,
  minutes: 48
})

/** A failed setup of a board of two states, by two people */
const SETUP_FAILED = Object.freeze({
  ...STARTED,
  kind: 'setupFailed',
  board: 'states:17,18',
  boardName: 'Great Lakes',
  prebuilt: false,
  people: 2,
  botKinds: {},
  source: 'landCover'
})

const DAY = '2026-12-09'

describe('eventRow', () => {
  it('should keep a started game, with its mixes as sorted JSON', () => {
    expect(eventRow(STARTED, DAY)).toEqual({
      // Random, so nothing records the order rows arrived in
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      day: DAY,
      kind: 'started',
      version: '0.7.0',
      board: '27',
      board_name: 'Minnesota',
      prebuilt: 1,
      people: 1,
      bots: 2,
      bot_kinds: '{"fast":1,"standard":1}',
      settings: '{"limitTownBuilders":true,"requireMajorCityStart":false}',
      winner: null,
      winner_bot_kind: null,
      rounds: null,
      minutes: null,
      source: null
    })
  })

  it('should keep a finished game with its winner, rounds and minutes', () => {
    expect(eventRow(FINISHED, DAY)).toMatchObject({
      kind: 'finished',
      winner: 'bot',
      winner_bot_kind: 'fast',
      rounds: 31,
      minutes: 48
    })
  })

  it("should keep a person's win, which names no kind", () => {
    expect(eventRow({ ...FINISHED, winner: 'person', winnerBotKind: null }, DAY)).toMatchObject({
      winner: 'person',
      winner_bot_kind: null
    })
  })

  it('should keep a failed setup with its source, and a game of people only', () => {
    expect(eventRow(SETUP_FAILED, DAY)).toMatchObject({
      kind: 'setupFailed',
      board: 'states:17,18',
      prebuilt: 0,
      bots: 0,
      bot_kinds: '{}',
      source: 'landCover'
    })
  })

  it("should take this version of the game, and a pre-release's", () => {
    expect(eventRow({ ...STARTED, version }, DAY)).not.toBeNull()
    expect(eventRow({ ...STARTED, version: '1.0.0-rc.1' }, DAY)).toMatchObject({
      version: '1.0.0-rc.1'
    })
  })

  it('should give each row a different id', () => {
    expect(eventRow(STARTED, DAY).id).not.toBe(eventRow(STARTED, DAY).id)
  })

  it('should drop fields the game does not send', () => {
    const row = eventRow({ ...STARTED, name: 'Ann', email: 'ann@example.com' }, DAY)

    expect(JSON.stringify(row)).not.toMatch(/Ann|example/)
  })

  it.each([
    ['not an object', 'started'],
    ['an unknown kind', { ...STARTED, kind: 'deleted' }],
    ['a made-up version', { ...STARTED, version: 'latest' }],
    ['a board that is no key', { ...STARTED, board: "27'; DROP TABLE events" }],
    ['a board name with a control character', { ...STARTED, boardName: 'Minne\nsota' }],
    ['a board name too long', { ...STARTED, boardName: 'x'.repeat(81) }],
    ['prebuilt not true or false', { ...STARTED, prebuilt: 'yes' }],
    ['a fraction of a person', { ...STARTED, people: 1.5 }],
    ['nobody playing', { ...STARTED, people: 0, botKinds: {} }],
    ['too many computer players', { ...STARTED, botKinds: { standard: 15, fast: 15 } }],
    ['a kind with none', { ...STARTED, botKinds: { standard: 0 } }],
    ['a kind with an odd name', { ...STARTED, botKinds: { 'stand ard': 1 } }],
    ['bot kinds as a list', { ...STARTED, botKinds: [1] }],
    ['a setting that is not true or false', { ...STARTED, settings: { requireMajorCityStart: 1 } }],
    [
      'too many settings',
      { ...STARTED, settings: Object.fromEntries([...'abcdefghijk'].map((key) => [key, true])) }
    ],
    ['a win by nobody', { ...FINISHED, winner: 'nobody' }],
    ['a computer player win by a kind not in the game', { ...FINISHED, winnerBotKind: 'clever' }],
    ["a person's win naming a kind", { ...FINISHED, winner: 'person' }],
    ['no rounds', { ...FINISHED, rounds: 0 }],
    ['minutes past belief', { ...FINISHED, minutes: 1e9 }],
    ['a failed setup with no source', { ...SETUP_FAILED, source: undefined }],
    ['a source with an odd name', { ...SETUP_FAILED, source: 'land cover!' }]
  ])('should turn away %s', (what, event) => {
    expect(eventRow(event, DAY)).toBeNull()
  })
})

describe('handleStats', () => {
  const URL_ = `https://roaringsteel.com${STATS_PATH}`
  const NOW = new Date('2026-12-09T23:30:00Z')

  /** A stand-in for the D1 database, recording what was bound */
  function fakeDatabase({ fails = false } = {}) {
    const run = fails ? vi.fn().mockRejectedValue(new Error('D1 is down')) : vi.fn()
    const bind = vi.fn(() => ({ run }))
    const prepare = vi.fn(() => ({ bind }))
    return { env: { STATS: { prepare } }, prepare, bind }
  }

  /** A POST of the body, from the site itself unless told otherwise */
  function post(body, headers = { Origin: 'https://roaringsteel.com' }) {
    return new Request(URL_, {
      method: 'POST',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body)
    })
  }

  it('should keep an event, binding its values, with the day it arrived (UTC)', async () => {
    const db = fakeDatabase()

    const response = await handleStats(post(FINISHED), db.env, NOW)

    expect(response.status).toBe(204)
    expect(db.prepare.mock.calls[0][0]).toMatch(/^INSERT INTO events \(id, day, kind,.*\?\)$/)
    const values = db.bind.mock.calls[0]
    expect(values).toHaveLength(16)
    expect(values.slice(1, 4)).toEqual(['2026-12-09', 'finished', '0.7.0'])
    expect(values.slice(-5)).toEqual(['bot', 'fast', 31, 48, null])
  })

  it('should take an event from outside a browser, which sends no Origin', async () => {
    const db = fakeDatabase()

    expect((await handleStats(post(STARTED, {}), db.env, NOW)).status).toBe(204)
  })

  it('should refuse anything but a POST', async () => {
    const db = fakeDatabase()

    const response = await handleStats(new Request(URL_), db.env, NOW)

    expect(response.status).toBe(405)
    expect(response.headers.get('Allow')).toBe('POST')
    expect(db.prepare).not.toHaveBeenCalled()
  })

  it('should refuse a post from another website', async () => {
    const db = fakeDatabase()

    const response = await handleStats(
      post(STARTED, { Origin: 'https://elsewhere.example' }),
      db.env,
      NOW
    )

    expect(response.status).toBe(403)
    expect(db.prepare).not.toHaveBeenCalled()
  })

  it('should refuse a body too big to be an event that does not say how long it is', async () => {
    const db = fakeDatabase()
    const piece = new TextEncoder().encode('x'.repeat(1000))
    let piecesSent = 0
    // A body sent in pieces with no Content-Length, which would go on forever
    const endless = new ReadableStream({
      pull(controller) {
        piecesSent++
        controller.enqueue(piece)
      }
    })
    const request = new Request(URL_, { method: 'POST', body: endless, duplex: 'half' })

    expect((await handleStats(request, db.env, NOW)).status).toBe(413)
    // Stopped reading soon after the limit, not at the end of the body
    expect(piecesSent).toBeLessThan(10)
    expect(db.prepare).not.toHaveBeenCalled()
  })

  it('should refuse a body too big to be an event', async () => {
    const db = fakeDatabase()
    const big = JSON.stringify({ ...STARTED, padding: 'x'.repeat(MAX_EVENT_BYTES) })

    expect((await handleStats(post(big), db.env, NOW)).status).toBe(413)
    expect(db.prepare).not.toHaveBeenCalled()
  })

  it('should refuse a body that is not JSON, or not an event', async () => {
    const db = fakeDatabase()

    expect((await handleStats(post('{not json'), db.env, NOW)).status).toBe(400)
    expect((await handleStats(post({ kind: 'started' }), db.env, NOW)).status).toBe(400)
    expect(db.prepare).not.toHaveBeenCalled()
  })

  it("should answer 500 when the database won't take it, logging nothing from the event", async () => {
    const db = fakeDatabase({ fails: true })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    const response = await handleStats(post(STARTED), db.env, NOW)

    expect(response.status).toBe(500)
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/Minnesota/)
  })
})
