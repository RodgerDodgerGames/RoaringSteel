/**
 * Board Builder Run Tests (scripts/boards/main.mjs)
 *
 * The builder builds every board the Area Select screen offers, each once
 * however many groupings offer it, can be told to build just some, and
 * names each file by its contents. A refresh carried on in parts knows the
 * boards already rebuilt, and each run is summed up in words for the issue
 * the monthly refresh opens.
 */

import { afterEach, beforeEach, describe, it, expect } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  boardFileName,
  earlierManifest,
  everyBoard,
  pickBoards,
  rebuiltSince,
  refreshSummary
} from '../../../scripts/boards/main.mjs'
import { boardGroupings, boardKey, boardsFor, lower48Outlines } from '@/composables/setup/boards'
import usStates from '@/config/usStates'

/**
 * A small square outline for every state, side by side, standing in for
 * us-states.geojson: joining real outlines into regions takes seconds.
 */
const stateFeatures = usStates.map(({ fips, name }, i) => ({
  type: 'Feature',
  properties: { STATE: fips, NAME: name },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [i * 2, 0],
        [i * 2 + 1, 0],
        [i * 2 + 1, 1],
        [i * 2, 1],
        [i * 2, 0]
      ]
    ]
  }
}))

describe('everyBoard', () => {
  const boards = everyBoard(stateFeatures)
  const keys = boards.map(boardKey)

  it('builds each board once, however many groupings offer it', () => {
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('builds every board the Area Select screen offers', () => {
    const outlines = lower48Outlines(stateFeatures)
    boardGroupings().forEach(({ id }) =>
      boardsFor(id, outlines).forEach((board) => expect(keys).toContain(boardKey(board)))
    )
  })
})

describe('pickBoards', () => {
  const boards = everyBoard(stateFeatures)

  it('picks boards by name, without regard to case, or by key', () => {
    const picked = pickBoards(boards, ['iowa', '27'])
    expect(picked.map(({ properties }) => properties.NAME).sort()).toEqual(['Iowa', 'Minnesota'])
  })

  it('picks every board when none is named', () => {
    expect(pickBoards(boards, [])).toBe(boards)
  })

  it('stops on a name that is no board', () => {
    expect(() => pickBoards(boards, ['Atlantis'])).toThrow('No board named: Atlantis')
  })
})

describe('boardFileName', () => {
  it("names a file by its board and its contents' hash", () => {
    const name = boardFileName('New England', Buffer.from('one'))
    expect(name).toMatch(/^new-england-[0-9a-f]{12}\.json\.gz$/)
    expect(boardFileName('New England', Buffer.from('one'))).toBe(name)
    expect(boardFileName('New England', Buffer.from('two'))).not.toBe(name)
  })
})

describe('earlierManifest', () => {
  /** A board build folder, made for the test */
  let outDir
  beforeEach(async () => {
    outDir = await mkdtemp(join(tmpdir(), 'board-build-'))
  })
  afterEach(() => rm(outDir, { recursive: true }))

  /** Writes a version's manifest, listing one board */
  const writeManifest = (version, towns) =>
    writeFile(
      join(outDir, `manifest-v${version}.json`),
      JSON.stringify({ boards: { 44: { stats: { towns } } } })
    )

  it('gives the newest manifest before the version', async () => {
    await writeManifest(1, 3)
    await writeManifest(2, 5)
    await writeManifest(4, 9)

    expect((await earlierManifest(outDir, 4)).boards[44].stats.towns).toBe(5)
    expect((await earlierManifest(outDir, 2)).boards[44].stats.towns).toBe(3)
  })

  it('gives a manifest listing no boards when there is none before', async () => {
    await writeManifest(2, 5)

    expect(await earlierManifest(outDir, 2)).toEqual({ boards: {} })
  })
})

describe('rebuiltSince', () => {
  const SINCE = '2026-12-01T09:00:00.000Z'

  it('counts a board built at or after the time', () => {
    expect(rebuiltSince({ builtAt: SINCE }, SINCE)).toBe(true)
    expect(rebuiltSince({ builtAt: '2026-12-01T11:30:00.000Z' }, SINCE)).toBe(true)
  })

  it('counts neither a board built before nor one never built', () => {
    expect(rebuiltSince({ builtAt: '2026-11-30T23:59:59.000Z' }, SINCE)).toBe(false)
    expect(rebuiltSince(undefined, SINCE)).toBe(false)
  })
})

describe('refreshSummary', () => {
  const STARTED = '2026-12-03T09:17:00.000Z'

  /** A board that passed, with its counts before and after */
  const passed = (name, changed, previousTowns = 26) => ({
    name,
    passed: true,
    changed,
    file: `${name.toLowerCase()}-0123456789ab.json.gz`,
    stats: { towns: 26, industries: 25, cells: 115200 },
    previousStats: { towns: previousTowns, industries: 25, cells: 115200 }
  })

  /** A run's report */
  const report = (boards, extra = {}) => ({
    startedAt: STARTED,
    since: STARTED,
    reasons: ['ACS 5-year: the newest release is 2025 (was 2024)'],
    boards,
    ...extra
  })

  it('names the boards that changed, with the counts that moved, and why', () => {
    const summary = refreshSummary(
      report([passed('Iowa', true, 24), passed('Ohio', false)], { sourcesRecorded: true }),
      3
    )

    expect(summary.title).toBe('Board refresh: 1 board changed (build version 3)')
    expect(summary.worthAnIssue).toBe(true)
    expect(summary.body).toContain('- ACS 5-year: the newest release is 2025 (was 2024)')
    expect(summary.body).toContain('| Iowa | 24 → 26 | 25 | 115200 | iowa-0123456789ab.json.gz |')
    expect(summary.body).toContain('1 board rebuilt with no change.')
    expect(summary.body).toContain('is recorded')
  })

  it('leads with the failures, giving the first line of each problem', () => {
    const failed = {
      name: 'Texas',
      passed: false,
      problems: ['The build stopped: Error: boom\n    at buildBoard (x.mjs:1:1)', 'Request failed']
    }
    const summary = refreshSummary(report([passed('Iowa', true), failed]), 3)

    expect(summary.title).toBe('Board refresh: 1 board failed (build version 3)')
    expect(summary.worthAnIssue).toBe(true)
    expect(summary.body).toContain(
      '- **Texas**\n  - The build stopped: Error: boom\n  - Request failed'
    )
    expect(summary.body).not.toContain('at buildBoard')
    expect(summary.body).toContain("isn't recorded")
  })

  it('says which boards were tried again after failing at first, and how they did', () => {
    const again = { ...passed('Iowa', false), triedAgain: true }
    const stillFailing = { name: 'Texas', passed: false, problems: ['No answer'], triedAgain: true }
    const summary = refreshSummary(report([again, stillFailing, passed('Ohio', false)]), 3)

    expect(summary.body).toContain(
      'Tried again after a pause, having failed at first: Iowa (passed), Texas (failed again).'
    )
  })

  it("isn't worth an issue when every board came out the same", () => {
    const summary = refreshSummary(report([passed('Iowa', false)], { sourcesRecorded: true }), 3)

    expect(summary.worthAnIssue).toBe(false)
    expect(summary.title).toBe('Board refresh: 0 boards changed (build version 3)')
  })

  it('lists boards new at the build version apart from those that changed', () => {
    const added = { ...passed('Iowa', false, 24), isNew: true }
    const summary = refreshSummary(report([added], { sourcesRecorded: true }), 3)

    expect(summary.title).toBe('Board refresh: 1 board built at build version 3')
    expect(summary.worthAnIssue).toBe(true)
    expect(summary.body).toContain('## New at build version 3')
    expect(summary.body).not.toContain('## Changed')
    expect(summary.body).not.toContain('rebuilt with no change')
  })

  it('says when a run carried on an earlier one, and when it ran out of time', () => {
    const summary = refreshSummary(
      report([passed('Iowa', true)], {
        since: '2026-12-03T03:00:00.000Z',
        stopped: true,
        remaining: ['Ohio', 'Texas']
      }),
      3
    )

    expect(summary.body).toContain('carried on a refresh begun 2026-12-03T03:00:00.000Z')
    expect(summary.body).toContain('time limit with 2 boards left (Ohio, Texas)')
  })
})
