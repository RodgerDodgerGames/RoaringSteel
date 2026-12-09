/**
 * Board Builder Network Tests (scripts/boards/network.mjs)
 *
 * The builder's stand-in for fetch keeps a copy of every answer worth
 * keeping, reuses copies by mode, is patient with each host (one request at
 * a time, backing off one that struggles, until its board's patience is
 * spent), names itself, serves the game's own files, and notes how every
 * request ended, so a board built while one failed can be refused.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  USER_AGENT,
  asksWhatsNewest,
  copyKey,
  createGate,
  createNetwork,
  isFailure,
  outcomeOf,
  retryAfterMs
} from '../../../scripts/boards/network.mjs'

/**
 * A clock whose waits pass at once, moving its time on by as much, and
 * which keeps a list of them
 */
function fakeClock() {
  const clock = {
    time: 0,
    slept: [],
    now: () => clock.time,
    sleep: async (ms) => {
      clock.slept.push(ms)
      clock.time += ms
    }
  }
  return clock
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const BACK_OFF = [30 * SECOND, MINUTE, 2 * MINUTE, 5 * MINUTE]

describe('copyKey', () => {
  it('leaves keys out of the address a copy is filed under', () => {
    expect(copyKey('https://api.census.gov/data?get=NAME&key=secret&for=state:44')).toBe(
      'https://api.census.gov/data?get=NAME&for=state%3A44'
    )
    expect(copyKey('https://example.test/tiles/1/2/3?access_token=pk.abc')).toBe(
      'https://example.test/tiles/1/2/3'
    )
  })
})

describe('asksWhatsNewest', () => {
  it("knows the jobs data's year lookup and the land cover server's description", () => {
    expect(
      asksWhatsNewest(
        copyKey(
          'https://api.census.gov/data/timeseries/qwi/sa?get=Emp&for=state:44&time=from%202020%20to%202026&key=k'
        )
      )
    ).toBe(true)
    expect(
      asksWhatsNewest(
        'https://dmsdata.cr.usgs.gov/geoserver/x/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetCapabilities'
      )
    ).toBe(true)
  })

  it('takes the data itself for data', () => {
    // The jobs data, for a state's metro areas
    expect(
      asksWhatsNewest(
        copyKey(
          'https://api.census.gov/data/timeseries/qwi/sa?get=Emp&for=metropolitan%20statistical%20area/micropolitan%20statistical%20area:*&in=state:44&industry=311'
        )
      )
    ).toBe(false)
    // A land cover picture
    expect(
      asksWhatsNewest('https://dmsdata.cr.usgs.gov/geoserver/x/wms?REQUEST=GetMap&TIME=2023')
    ).toBe(false)
    expect(
      asksWhatsNewest('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/10/1/2.png')
    ).toBe(false)
  })
})

describe('isFailure', () => {
  it('counts no answer, server errors and "wait" answers as failures', () => {
    expect(isFailure('Request timed out after 30000ms')).toBe(true)
    expect(isFailure(500)).toBe(true)
    expect(isFailure(503)).toBe(true)
    expect(isFailure(408)).toBe(true)
    expect(isFailure(429)).toBe(true)
  })

  it("counts a server's considered answers, 404 included, as no failure", () => {
    expect(isFailure(200)).toBe(false)
    expect(isFailure(204)).toBe(false)
    expect(isFailure(404)).toBe(false)
    expect(isFailure(400)).toBe(false)
  })
})

describe('createGate', () => {
  /** A gate whose hosts allow `inFlight` at once, half a second apart */
  const gate = (clock, inFlight = 1) =>
    createGate(() => ({ gapMs: 500, inFlight }), BACK_OFF, clock)

  it('lets one request at a time start to a host, each its gap after the last', async () => {
    const clock = fakeClock()
    const { take, release } = gate(clock)
    const started = []

    await take('slow.test')
    started.push(clock.now())
    // The second waits for the first to be over, then for its gap
    const second = take('slow.test').then(() => started.push(clock.now()))
    await Promise.resolve()
    expect(started).toEqual([0])
    release('slow.test')
    await second

    expect(started).toEqual([0, 500])
  })

  it('lets as many as a host allows start alongside, and other hosts alone', async () => {
    const clock = fakeClock()
    const { take } = gate(clock, 2)
    await take('wide.test')
    await take('wide.test')
    await take('other.test')
    // Spaced, but neither waited for the other to finish
    expect(clock.slept).toEqual([500])
  })

  it('backs a failing host off longer each time, and steps back down after a success', async () => {
    const clock = fakeClock()
    const { failed, succeeded } = gate(clock)
    /** A failure once the last back-off is over */
    const failLater = (host) => {
      clock.time += 10 * MINUTE
      return failed(host)
    }
    expect([1, 2, 3, 4, 5].map(() => failLater('down.test'))).toEqual([
      30 * SECOND,
      MINUTE,
      2 * MINUTE,
      5 * MINUTE,
      5 * MINUTE
    ])
    succeeded('down.test')
    expect(failLater('down.test')).toBe(2 * MINUTE)
    // Each host on its own
    expect(failed('other.test')).toBe(30 * SECOND)
  })

  it('makes the next request wait out a back-off, or longer if the server asked, within reason', async () => {
    const clock = fakeClock()
    const { take, release, failed } = gate(clock)
    await take('busy.test')
    expect(failed('busy.test', 90 * SECOND)).toBe(90 * SECOND)
    release('busy.test')

    await take('busy.test')
    expect(clock.now()).toBe(90 * SECOND)
    // Two hours asked for is five minutes given: the board's patience decides
    expect(failed('busy.test', 2 * 60 * MINUTE)).toBe(5 * MINUTE)
  })

  it('counts tries that fail together as one bad patch', async () => {
    const clock = fakeClock()
    const { failed, failingSince } = gate(clock, 6)
    // Six tries started together at 0, failing one after another
    clock.time = 2 * MINUTE
    const backOffs = [1, 2, 3, 4, 5, 6].map(() => failed('tiles.test', 0, 0))
    expect(backOffs).toEqual(Array(6).fill(30 * SECOND))
    expect(failingSince('tiles.test')).toBe(2 * MINUTE)
    // A try started after them climbs the ladder
    expect(failed('tiles.test', 0, clock.now() + 1)).toBe(MINUTE)
  })

  it('holds back a request already on its way to start when a back-off is set', async () => {
    const clock = fakeClock()
    const { take, failed } = gate(clock, 2)
    await take('wide.test')
    // The second is spaced half a second on; while it waits, the first fails
    const sleep = clock.sleep
    clock.sleep = async (ms) => {
      clock.sleep = sleep
      await sleep(ms)
      failed('wide.test')
    }
    await take('wide.test')
    expect(clock.now()).toBe(500 + 30 * SECOND)
  })

  it('gives a place straight back for a request no longer wanted', async () => {
    const clock = fakeClock()
    const { take, release, failed } = gate(clock)
    await take('down.test')
    let wanted = true
    const waiting = take('down.test', () => wanted)
    failed('down.test')
    wanted = false
    release('down.test')

    expect(await waiting).toBe(false)
    // No back-off waited out for it, and the place is free
    expect(clock.slept).toEqual([])
    expect(await take('down.test')).toBe(true)
  })
})

describe('retryAfterMs', () => {
  it('reads a number of seconds or a time, and nothing else', () => {
    const now = Date.parse('2026-12-09T12:00:00Z')
    expect(retryAfterMs('120', now)).toBe(2 * MINUTE)
    expect(retryAfterMs('Wed, 09 Dec 2026 12:05:00 GMT', now)).toBe(5 * MINUTE)
    expect(retryAfterMs('Wed, 09 Dec 2026 11:00:00 GMT', now)).toBe(0)
    expect(retryAfterMs('soon', now)).toBe(0)
    expect(retryAfterMs(null, now)).toBe(0)
  })
})

describe('outcomeOf', () => {
  const json = (value) => Buffer.from(JSON.stringify(value))

  it('takes the status of an ordinary answer', () => {
    expect(outcomeOf(200, json({ features: [] }))).toBe(200)
    expect(outcomeOf(404, Buffer.from('not found'))).toBe(404)
    expect(outcomeOf(204, null)).toBe(204)
  })

  it('finds a server error wrapped in a success, as TIGERweb sends them', () => {
    expect(outcomeOf(200, json({ error: { code: 500, message: 'Unable to complete' } }))).toBe(
      'Error 500 in a 200 answer'
    )
  })

  it("takes a wrapped error that's the server's considered answer as it is", () => {
    expect(outcomeOf(200, json({ error: { code: 400, message: 'Invalid query' } }))).toBe(200)
  })
})

describe('createNetwork', () => {
  let dir
  let publicDir
  let copiesDir
  /** What the fake server answers, by address */
  let answers
  let realFetch

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'board-network-'))
    publicDir = join(dir, 'public')
    copiesDir = join(dir, 'copies')
    await mkdir(join(publicDir, 'data'), { recursive: true })
    await writeFile(join(publicDir, 'data/water.json'), '{"rivers":[]}')
    answers = {
      'https://data.test/ok': { status: 200, body: 'fresh' },
      'https://data.test/missing': { status: 404, body: 'no such year' },
      'https://data.test/broken': { status: 500, body: 'oops' },
      'https://data.test/wrapped': { status: 200, body: '{"error":{"code":503}}' }
    }
    realFetch = vi.fn(async (url) => {
      const { status, body } = answers[copyKey(url)]
      return new Response(body, { status, headers: { 'content-type': 'text/plain' } })
    })
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  /**
   * A network over the fake server, with no gaps between requests, a clock
   * whose waits pass at once, and by default no patience: a failure is
   * final, and its board asks nothing more
   */
  const network = (mode, options = {}) =>
    createNetwork({
      publicDir,
      copiesDir,
      mode,
      realFetch,
      settingsFor: () => ({ gapMs: 0, inFlight: 1 }),
      patienceMs: 0,
      clock: fakeClock(),
      log: () => {},
      ...options
    })

  it('fetches afresh, names itself, and asks only once a run', async () => {
    const { fetch } = network('live')

    expect(await (await fetch('https://data.test/ok?key=secret')).text()).toBe('fresh')
    expect(await (await fetch('https://data.test/ok?key=secret')).text()).toBe('fresh')

    expect(realFetch).toHaveBeenCalledTimes(1)
    expect(realFetch.mock.calls[0][1].headers['User-Agent']).toBe(USER_AGENT)
  })

  it('serves the game’s own files from public/', async () => {
    const { fetch } = network('live')
    const response = await fetch('/data/water.json')
    expect(await response.json()).toEqual({ rivers: [] })
    expect(response.headers.get('content-type')).toBe('application/json')
    expect((await fetch('/data/nothing.json')).status).toBe(404)
    expect(realFetch).not.toHaveBeenCalled()
  })

  it('rebuilds offline from the copies, a "not found" included', async () => {
    const live = network('live')
    await live.fetch('https://data.test/ok')
    await live.fetch('https://data.test/missing')

    const offline = network('offline')
    expect(await (await offline.fetch('https://data.test/ok')).text()).toBe('fresh')
    const missing = await offline.fetch('https://data.test/missing')
    expect(missing.status).toBe(404)
    expect(await missing.text()).toBe('no such year')
    expect(realFetch).toHaveBeenCalledTimes(2)
  })

  it('keeps no copy of a failure, so offline it fails again', async () => {
    const live = network('live')
    expect((await live.fetch('https://data.test/broken')).status).toBe(500)

    const offline = network('offline')
    await expect(offline.fetch('https://data.test/broken')).rejects.toThrow(/No saved copy/)
    expect(offline.takeOutcomes().get('https://data.test/broken')).toMatch(/No saved copy/)
  })

  it('tries again after an error wrapped in a success, keeping no copy of it', async () => {
    const { fetch, takeOutcomes } = network('live', { patienceMs: 10 * MINUTE })
    realFetch.mockImplementationOnce(async () => new Response('{"error":{"code":503}}'))
    answers['https://data.test/wrapped'].body = '{"features":[]}'

    expect(await (await fetch('https://data.test/wrapped')).json()).toEqual({ features: [] })
    expect(realFetch).toHaveBeenCalledTimes(2)
    expect(takeOutcomes().get('https://data.test/wrapped')).toBe(200)

    const offline = network('offline')
    expect(await (await offline.fetch('https://data.test/wrapped')).json()).toEqual({
      features: []
    })
  })

  it("doesn't count a request left over from the last board against the next", async () => {
    let answer
    realFetch.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const { fetch, takeOutcomes } = network('live')

    const leftOver = fetch('https://data.test/broken')
    await vi.waitFor(() => expect(answer).toBeDefined())
    takeOutcomes() // the next board starts
    answer(new Response('oops', { status: 500 }))
    await leftOver

    expect(takeOutcomes().size).toBe(0)
  })

  it('reuses earlier copies, fetching only what has none', async () => {
    await network('live').fetch('https://data.test/ok')
    answers['https://data.test/ok'].body = 'newer'

    const reuse = network('reuse')
    expect(await (await reuse.fetch('https://data.test/ok')).text()).toBe('fresh')
    await reuse.fetch('https://data.test/missing')
    expect(realFetch).toHaveBeenCalledTimes(2)

    // Live, the same address is fetched afresh and its copy replaced
    expect(await (await network('live').fetch('https://data.test/ok')).text()).toBe('newer')
  })

  it('reusing, asks again what the newest data is, and after a "not found"', async () => {
    const lookup = 'https://api.census.gov/data/timeseries/qwi/sa?get=Emp&for=state%3A44'
    answers[lookup] = { status: 200, body: 'up to 2025' }
    const live = network('live')
    await live.fetch(lookup)
    await live.fetch('https://data.test/missing')
    answers[lookup].body = 'up to 2026'
    answers['https://data.test/missing'] = { status: 200, body: 'out now' }

    const reuse = network('reuse')
    expect(await (await reuse.fetch(lookup)).text()).toBe('up to 2026')
    expect(await (await reuse.fetch('https://data.test/missing')).text()).toBe('out now')
    // Asked once a run, as any other address
    await reuse.fetch(lookup)
    expect(realFetch).toHaveBeenCalledTimes(4)

    // Offline, the copies are all there is
    const offline = network('offline')
    expect(await (await offline.fetch(lookup)).text()).toBe('up to 2026')
    expect(realFetch).toHaveBeenCalledTimes(4)
  })

  it('notes how each address ended, then forgets', async () => {
    const { fetch, takeOutcomes } = network('live')
    await fetch('https://data.test/ok')
    await fetch('https://data.test/missing')
    await fetch('https://data.test/broken')
    expect(takeOutcomes()).toEqual(
      new Map([
        ['https://data.test/ok', 200],
        ['https://data.test/missing', 404],
        ['https://data.test/broken', 500]
      ])
    )
    expect(takeOutcomes().size).toBe(0)

    // The next board, whose request gets no answer at all
    realFetch.mockRejectedValueOnce(new Error('connection reset'))
    await expect(fetch('https://data.test/gone')).rejects.toThrow('connection reset')
    expect(takeOutcomes()).toEqual(new Map([['https://data.test/gone', 'connection reset']]))
  })

  it('waits out a struggling server, longer each time, and keeps the answer it gets', async () => {
    const clock = fakeClock()
    const { fetch, takeOutcomes } = network('live', { patienceMs: 10 * MINUTE, clock })
    realFetch
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce(
        new Response('wait', { status: 429, headers: { 'Retry-After': '240' } })
      )

    expect(await (await fetch('https://data.test/ok')).text()).toBe('fresh')
    expect(realFetch).toHaveBeenCalledTimes(4)
    // Its own back-offs, then the longer wait the server asked for
    expect(clock.slept).toEqual([30 * SECOND, MINUTE, 4 * MINUTE])
    expect(takeOutcomes().get('https://data.test/ok')).toBe(200)
    expect(await (await network('offline').fetch('https://data.test/ok')).text()).toBe('fresh')
  })

  it('gives a board up once its patience is spent, and asks nothing more for it', async () => {
    const { fetch, takeOutcomes } = network('live', { patienceMs: 2 * MINUTE })

    // Waits of 30 seconds and a minute fit in its two minutes; the third
    // failure's two would not
    const response = await fetch('https://data.test/broken')
    expect(response.status).toBe(500)
    expect(realFetch).toHaveBeenCalledTimes(3)

    await expect(fetch('https://data.test/ok')).rejects.toThrow(/gave up/)
    expect(realFetch).toHaveBeenCalledTimes(3)
    expect(takeOutcomes()).toEqual(
      new Map([
        ['https://data.test/broken', 500],
        ['https://data.test/ok', 'Not asked: its board gave up on a struggling server']
      ])
    )

    // The next board starts with its patience whole
    expect(await (await fetch('https://data.test/ok')).text()).toBe('fresh')
  })

  it('gives up a try that gets no answer in time', async () => {
    realFetch.mockImplementationOnce(
      (url, { signal }) =>
        new Promise((resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason))
        )
    )
    const { fetch } = network('live', { tryTimeoutMs: 20 })
    await expect(fetch('https://data.test/ok')).rejects.toThrow('No answer within 0.02 seconds')
  })

  it('asks a host one request at a time, however many the setup asks at once', async () => {
    const answered = []
    realFetch.mockImplementation(async (url) => {
      answered.push(`start ${url}`)
      await new Promise((resolve) => setTimeout(resolve, 5))
      answered.push(`end ${url}`)
      return new Response('fine')
    })
    const { fetch } = network('live')

    await Promise.all([fetch('https://data.test/a'), fetch('https://data.test/b')])
    expect(answered).toEqual([
      'start https://data.test/a',
      'end https://data.test/a',
      'start https://data.test/b',
      'end https://data.test/b'
    ])
  })
})
