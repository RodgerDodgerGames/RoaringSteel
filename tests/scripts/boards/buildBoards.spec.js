/**
 * Board Builder Run Tests: the Monthly Refresh (scripts/boards/main.mjs)
 *
 * How a run of every board behaves for the monthly refresh, with the
 * building itself, the data lookups and the checks stood in for:
 * - it records the data the boards came from only once every board is
 *   rebuilt and passes, so the next check knows what they were built from;
 * - it stops starting boards when its time is up, listing those left;
 * - the next part carries on, skipping the boards already rebuilt, and
 *   records the data its first part looked up;
 * - a board whose data hasn't changed comes out the same file, and isn't
 *   reported as changed;
 * - a board that failed on its counts alone is marked so, for the issue to
 *   suggest accepting the changes; one whose download failed too isn't;
 * - a board that failed is tried once more at the end of the run, unless
 *   it failed on its counts alone or there's no time or call for it.
 */

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import usStates from '@/config/usStates'
import { BOARD_BUILD_VERSION, manifestName } from '@/composables/setup/boardFile'

/** Each board as the builder makes it, from the test's data */
const mockBuildBoard = vi.hoisted(() => vi.fn())
vi.mock('../../../scripts/boards/buildBoard.mjs', () => ({ buildBoard: mockBuildBoard }))

/** The newest data, as the lookups find it */
const mockFetchSources = vi.hoisted(() => vi.fn())
vi.mock('../../../scripts/boards/sources.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchSources: mockFetchSources
}))

/** The checks of a board's counts and of its requests, which a test can fail */
const mockChangeProblems = vi.hoisted(() => vi.fn())
const mockRequestProblems = vi.hoisted(() => vi.fn())

// Every board passes its checks, unless its build fails outright or a test
// fails one of the two above
vi.mock('../../../scripts/boards/checks.mjs', () => {
  const none = () => []
  return {
    badNumbers: none,
    changeProblems: mockChangeProblems,
    gridProblems: none,
    lostCellProblems: none,
    requestProblems: mockRequestProblems,
    townProblems: none
  }
})

import { buildBoards } from '../../../scripts/boards/main.mjs'

/** A small square outline for every state, side by side (see main.spec.js) */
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

const SOURCES = { qwi: { 27: 2025 }, acs: 2024, landCover: [2023, 2024] }
const NEWER = { qwi: { 27: 2025 }, acs: 2025, landCover: [2023, 2024] }
const MINUTE = 60 * 1000

describe('buildBoards, for the monthly refresh', () => {
  let outDir
  let publicDir
  /** What every board's data says; changing it changes every board's file */
  let data

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-03T09:17:00.000Z'))
    outDir = await mkdtemp(join(tmpdir(), 'board-build-'))
    publicDir = await mkdtemp(join(tmpdir(), 'board-public-'))
    await mkdir(join(publicDir, 'data'))
    await writeFile(
      join(publicDir, 'data/us-states.geojson'),
      JSON.stringify({ type: 'FeatureCollection', features: stateFeatures })
    )
    data = 'jobs 2021-2025'
    mockFetchSources.mockReset().mockResolvedValue(SOURCES)
    mockChangeProblems.mockReset().mockReturnValue([])
    mockRequestProblems.mockReset().mockReturnValue([])
    mockBuildBoard.mockReset().mockImplementation(async (board) => ({
      file: {
        buildVersion: BOARD_BUILD_VERSION,
        board: { name: board.properties.NAME, states: [] },
        dataWindow: { start: 2021, end: 2025, middle: 2023 },
        caches: { data },
        grid: { landCoverYear: 2023, grid: {} }
      },
      stats: { towns: 5, industries: 4, cells: 100 },
      lostCells: {}
    }))
  })

  afterEach(async () => {
    vi.useRealTimers()
    await rm(outDir, { recursive: true })
    await rm(publicDir, { recursive: true })
  })

  /** Runs the builder over every board */
  const run = (options = {}) =>
    buildBoards({
      outDir,
      publicDir,
      only: [],
      pauseMs: 0,
      acceptChanges: false,
      takeOutcomes: () => new Map(),
      secondPassPauseMs: 0,
      ...options
    })

  const readOut = async (name) => JSON.parse(await readFile(join(outDir, name), 'utf8'))
  const manifest = () => readOut(manifestName(BOARD_BUILD_VERSION))

  it('records the data the boards came from once every board is rebuilt and passes', async () => {
    expect(await run()).toBe(true)

    const built = await manifest()
    expect(built.sources).toEqual(SOURCES)
    expect(built.pending).toBeUndefined()
    const report = await readOut('report.json')
    expect(report.sourcesRecorded).toBe(true)
    expect(report.boards.every(({ isNew, changed }) => isNew && !changed)).toBe(true)
    const summary = await readOut('summary.json')
    expect(summary.title).toBe(
      `Board refresh: ${report.boards.length} boards built at build version ${BOARD_BUILD_VERSION}`
    )
    expect(summary.worthAnIssue).toBe(true)
  })

  it('records nothing while a board fails', async () => {
    const build = mockBuildBoard.getMockImplementation()
    mockBuildBoard.mockImplementation(async (board) =>
      board.properties.NAME === 'Iowa' ? { error: 'The Census Bureau is down' } : build(board)
    )

    expect(await run()).toBe(false)

    const built = await manifest()
    expect(built.sources).toBeUndefined()
    expect((await readOut('report.json')).sourcesRecorded).toBeUndefined()
  })

  it('marks a board that failed on its counts alone, and not one whose download failed too', async () => {
    // Iowa's and Ohio's towns both moved, but Ohio also lost a download,
    // which accepting the changes wouldn't mend
    mockChangeProblems.mockImplementation((stats, previous) =>
      previous ? ['Towns changed by 40% (5 → 3), more than 25%'] : []
    )
    const build = mockBuildBoard.getMockImplementation()
    let ohio = false
    mockBuildBoard.mockImplementation(async (board) => {
      ohio = board.properties.NAME === 'Ohio'
      return build(board)
    })
    // A first run, compared with nothing and with every download made,
    // passes every board
    expect(await run()).toBe(true)

    mockRequestProblems.mockImplementation(() => (ohio ? ['Land cover request timed out'] : []))
    expect(await run()).toBe(false)

    const failed = (await readOut('report.json')).boards.filter(({ passed }) => !passed)
    const byName = Object.fromEntries(failed.map((board) => [board.name, board]))
    expect(byName.Iowa.onlyCountsMoved).toBe(true)
    expect(byName.Ohio.onlyCountsMoved).toBe(false)
    expect(byName.Ohio.problems).toEqual([
      'Land cover request timed out',
      'Towns changed by 40% (5 → 3), more than 25%'
    ])
  })

  it('tries a board whose request failed again at the end of the run, keeping it if it passes then', async () => {
    const build = mockBuildBoard.getMockImplementation()
    let iowaTries = 0
    let building = null
    mockBuildBoard.mockImplementation(async (board) => {
      building = board.properties.NAME
      if (building === 'Iowa') iowaTries++
      return build(board)
    })
    // Iowa's land cover times out the first time only
    mockRequestProblems.mockImplementation(() =>
      building === 'Iowa' && iowaTries === 1 ? ['Land cover: No answer within 120 seconds'] : []
    )

    expect(await run()).toBe(true)

    expect(iowaTries).toBe(2)
    const report = await readOut('report.json')
    const iowa = report.boards.filter(({ name }) => name === 'Iowa')
    expect(iowa).toHaveLength(1)
    expect(iowa[0]).toMatchObject({ passed: true, triedAgain: true })
    // Every board passed in the end, so the data is recorded
    expect(report.sourcesRecorded).toBe(true)
    expect((await manifest()).sources).toEqual(SOURCES)
  })

  it('tries again no board that failed otherwise, nor any with no second pass', async () => {
    expect(await run()).toBe(true)

    const build = mockBuildBoard.getMockImplementation()
    const tries = { Iowa: 0, Ohio: 0, Texas: 0 }
    let building = null
    mockBuildBoard.mockImplementation(async (board) => {
      building = board.properties.NAME
      if (building in tries) tries[building]++
      // Texas meets a fault in the code
      if (building === 'Texas') return { error: 'The build stopped: TypeError' }
      const built = await build(board)
      return { ...built, stats: { ...built.stats, name: building } }
    })
    // Iowa's towns move; Ohio's Census request fails
    mockChangeProblems.mockImplementation((stats) =>
      stats.name === 'Iowa' ? ['Towns changed by 40% (5 → 3), more than 25%'] : []
    )
    mockRequestProblems.mockImplementation(() => (building === 'Ohio' ? ['Census: Error 503'] : []))
    expect(await run()).toBe(false)
    expect(tries).toEqual({ Iowa: 1, Ohio: 2, Texas: 1 })

    // No second pass at all (an offline run)
    tries.Ohio = 0
    expect(await run({ secondPassPauseMs: null })).toBe(false)
    expect(tries.Ohio).toBe(1)
  })

  it('stops starting boards when its time is up, listing those left', async () => {
    const build = mockBuildBoard.getMockImplementation()
    mockBuildBoard.mockImplementation(async (board) => {
      vi.setSystemTime(Date.now() + 10 * MINUTE)
      return build(board)
    })

    await run({ stopAfterMs: 25 * MINUTE })

    // Started at 0, 10 and 20 minutes; at 30 the time was up
    expect(mockBuildBoard).toHaveBeenCalledTimes(3)
    const report = await readOut('report.json')
    const total = Object.keys((await manifest()).boards).length + report.remaining.length
    expect(report.stopped).toBe(true)
    expect(report.remaining).toHaveLength(total - 3)
    expect(report.sourcesRecorded).toBeUndefined()
    expect((await manifest()).pending).toEqual({ since: report.since, sources: SOURCES })
  })

  it("carries on a refresh, skipping boards rebuilt since it began, and records its first part's data", async () => {
    const build = mockBuildBoard.getMockImplementation()
    mockBuildBoard.mockImplementation(async (board) => {
      vi.setSystemTime(Date.now() + 10 * MINUTE)
      return build(board)
    })
    await run({ stopAfterMs: 25 * MINUTE })
    const first = await readOut('report.json')
    mockBuildBoard.mockClear()
    // New data is out by the time the next part starts
    mockFetchSources.mockResolvedValue(NEWER)

    await run({ since: first.since })

    expect(mockBuildBoard).toHaveBeenCalledTimes(first.remaining.length)
    const built = await manifest()
    expect(built.sources).toEqual(SOURCES)
    expect(built.pending).toBeUndefined()
  })

  it("doesn't count a board whose data hasn't changed as changed, and one whose has as changed", async () => {
    await run()
    vi.setSystemTime(Date.now() + 30 * 24 * 60 * MINUTE)

    await run()
    let summary = await readOut('summary.json')
    expect((await readOut('report.json')).boards.some(({ changed }) => changed)).toBe(false)
    expect(summary.worthAnIssue).toBe(false)

    data = 'jobs 2022-2026'
    await run()
    summary = await readOut('summary.json')
    expect((await readOut('report.json')).boards.every(({ changed }) => changed)).toBe(true)
    expect(summary.worthAnIssue).toBe(true)
  })
})
