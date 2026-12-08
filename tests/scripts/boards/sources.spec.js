/**
 * Board Data Sources Tests (scripts/boards/sources.mjs)
 *
 * The monthly refresh rebuilds the boards only when the government has
 * published newer data than they were built from: a state's new year of
 * jobs data, a new population release or a new year of land cover. These
 * check that the newest population release is found, that every kind of
 * new data is noticed and said in words, and that the boards are rebuilt
 * when some aren't built yet or the data they came from isn't recorded.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

const mockFetch = vi.hoisted(() => vi.fn())
vi.stubGlobal('fetch', mockFetch)

// Retries without the pause between them
vi.mock('@/composables/utils', async (importOriginal) => {
  const utils = await importOriginal()
  return {
    ...utils,
    fetchWithRetries: (url, options) => utils.fetchWithRetries(url, { ...options, pauseMs: 0 })
  }
})

import { fetchNewestAcs, refreshCheck, sourceChanges } from '../../../scripts/boards/sources.mjs'

/** The sources the boards were last built from */
const RECORDED = { qwi: { 27: 2025, 44: 2025 }, acs: 2024, landCover: [2022, 2023, 2024] }

/** An answer from the Census API */
const answer = (
  status,
  body = [
    ['NAME', 'us'],
    ['United States', '1']
  ]
) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body
})

describe('fetchNewestAcs', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('gives the newest year whose release is out, looking back from this year', async () => {
    mockFetch
      .mockResolvedValueOnce(answer(404))
      .mockResolvedValueOnce(answer(404))
      .mockResolvedValueOnce(answer(200))

    await expect(fetchNewestAcs(2026)).resolves.toBe(2024)
    const years = mockFetch.mock.calls.map(([url]) => new URL(url).pathname)
    expect(years).toEqual(['/data/2026/acs/acs5', '/data/2025/acs/acs5', '/data/2024/acs/acs5'])
  })

  it('fails when the API fails, rather than looking further back', async () => {
    mockFetch.mockResolvedValue(answer(503))

    await expect(fetchNewestAcs(2026)).rejects.toThrow('503')
  })

  it("fails on an answer that isn't a table, as a refused key's page is", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token <')
      }
    })

    await expect(fetchNewestAcs(2026)).rejects.toThrow("didn't answer with a table")
  })

  it('fails when no release in the lookback is out', async () => {
    mockFetch.mockResolvedValue(answer(404))

    await expect(fetchNewestAcs(2026)).rejects.toThrow('No ACS 5-year release')
  })
})

describe('sourceChanges', () => {
  it('finds nothing when the data is what the boards were built from', () => {
    expect(sourceChanges(RECORDED, structuredClone(RECORDED))).toEqual([])
  })

  it("notices a state's new year of jobs data, by the state's name", () => {
    const current = { ...RECORDED, qwi: { 27: 2026, 44: 2025 } }
    expect(sourceChanges(RECORDED, current)).toEqual([
      "QWI: Minnesota's newest full year is 2026 (was 2025)"
    ])
  })

  it('notices a state new to the boards', () => {
    const current = { ...RECORDED, qwi: { ...RECORDED.qwi, 19: 2025 } }
    expect(sourceChanges(RECORDED, current)).toEqual([
      "QWI: Iowa wasn't on the boards before (its newest full year is 2025)"
    ])
  })

  it('notices a new population release', () => {
    expect(sourceChanges(RECORDED, { ...RECORDED, acs: 2025 })).toEqual([
      'ACS 5-year: the newest release is 2025 (was 2024)'
    ])
  })

  it('notices land cover years added and taken away', () => {
    const current = { ...RECORDED, landCover: [2023, 2024, 2025] }
    expect(sourceChanges(RECORDED, current)).toEqual([
      'Annual NLCD: now has 2025',
      'Annual NLCD: no longer has 2022'
    ])
  })
})

describe('refreshCheck', () => {
  const boards = [
    { key: '44', name: 'Rhode Island' },
    { key: '27', name: 'Minnesota' }
  ]
  const built = { file: 'boards/x.json.gz', builtAt: '2026-12-01T00:00:00.000Z' }

  it('rebuilds nothing when every board is built from the newest data', () => {
    const manifest = { boards: { 44: built, 27: built }, sources: RECORDED }
    expect(refreshCheck({ manifest, boards, sources: RECORDED, buildVersion: 3 })).toEqual({
      needed: false,
      reasons: []
    })
  })

  it('rebuilds, saying why, when the data is newer', () => {
    const manifest = { boards: { 44: built, 27: built }, sources: RECORDED }
    const sources = { ...RECORDED, acs: 2025 }
    expect(refreshCheck({ manifest, boards, sources, buildVersion: 3 })).toEqual({
      needed: true,
      reasons: ['ACS 5-year: the newest release is 2025 (was 2024)']
    })
  })

  it('rebuilds when no board is built at the build version yet', () => {
    expect(
      refreshCheck({ manifest: { boards: {} }, boards, sources: RECORDED, buildVersion: 3 })
    ).toEqual({ needed: true, reasons: ['No boards are built at build version 3 yet'] })
  })

  it('rebuilds when some boards are missing', () => {
    const manifest = { boards: { 44: built }, sources: RECORDED }
    expect(refreshCheck({ manifest, boards, sources: RECORDED, buildVersion: 3 })).toEqual({
      needed: true,
      reasons: ['Not built yet: Minnesota']
    })
  })

  it("rebuilds when which data the boards came from isn't recorded", () => {
    const manifest = { boards: { 44: built, 27: built } }
    expect(refreshCheck({ manifest, boards, sources: RECORDED, buildVersion: 3 }).reasons).toEqual([
      "Which data the boards were built from isn't recorded yet"
    ])
  })
})
