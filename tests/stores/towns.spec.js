/**
 * Towns Store Tests
 *
 * Tests for the towns store including:
 * - Initial state
 * - Loading state transitions
 * - Error handling
 * - Cache usage, and the data window it was built for
 * - Placing towns at their main city, and leaving off those off the board
 * - The table of town points, which is empty except in the tests of it, so
 *   the rest can say where a town is through the lookups
 * - Town classification, and which major cities get Tourism
 */

import { readFileSync } from 'node:fs'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { distance } from '@turf/turf'

// Create hoisted mocks
const mockFetchPopulationData = vi.hoisted(() => vi.fn())
const mockPopulationData = vi.hoisted(() => ({ value: [] }))
const mockGetMSALatLon = vi.hoisted(() => vi.fn())
const mockFindPrincipalCity = vi.hoisted(() => vi.fn())
const mockUseCensus = vi.hoisted(() => vi.fn())
const mockFetchDataWindow = vi.hoisted(() => vi.fn())
const mockTownPoint = vi.hoisted(() => vi.fn())
const mockAtTownPoint = vi.hoisted(() => vi.fn())

vi.mock('@/composables/setup/useCensus', () => ({
  default: (...args) => {
    mockUseCensus(...args)
    return {
      populationData: mockPopulationData,
      fetchPopulationData: mockFetchPopulationData
    }
  }
}))

vi.mock('@/composables/setup/dataWindow', () => ({
  fetchDataWindow: mockFetchDataWindow
}))

vi.mock('@/composables/setup/useTigerWeb', () => ({
  default: mockGetMSALatLon,
  findPrincipalCity: mockFindPrincipalCity
}))

vi.mock('@/composables/setup/townPoints', () => ({
  townPoint: mockTownPoint,
  atTownPoint: mockAtTownPoint
}))

import { useTownsStore, mergeSites, percentOf, SETUP_STEPS } from '@/stores/towns'
import { useIndustryStore } from '@/stores/industry'
import { RequestError } from '@/composables/utils'
import { readCache, writeCache } from '@/composables/database'
import { useGridStore } from '@/stores/grid'
import { townIndustryConfig, townSizeConfig } from '@/config/towns'
import { pinSpeedUnit } from '../utils/boardScale'
import { makeIslandGrid, makeIslandTowns, ISLAND_SPEED_UNIT_KM } from '../utils/islandBoard'

/** The state's data window: QWI from 2021 to 2025 */
const WINDOW = { start: 2021, end: 2025, middle: 2023 }

/** The window a year earlier, before the latest year of QWI came out */
const EARLIER_WINDOW = { start: 2020, end: 2024, middle: 2022 }

/** A town's site as the cache holds it: where it is, and its population */
const CACHED_SITE = {
  msa: '12345',
  fullName: 'Minneapolis-St. Paul',
  name: 'Minneapolis',
  stateCode: '27',
  population: 400000,
  lon: -93.265,
  lat: 44.9778
}

/** The sites an earlier game kept for state 27, for an earlier window */
const EARLIER_CACHE = { dataWindow: EARLIER_WINDOW, sites: [CACHED_SITE] }

/** What the database keeps for state 27's town sites */
const cachedTowns = () => readCache('townSites_27')

/** The MSA codes of the towns in play */
const msaCodes = (towns) => towns.map((town) => town.msa)

describe('Towns Store', () => {
  let townsStore
  let industryStore

  beforeEach(() => {
    vi.clearAllMocks()
    // Reset mock data
    mockPopulationData.value = []
    // Default mock implementations
    mockFetchPopulationData.mockResolvedValue(undefined)
    // The first area looked up is at these coordinates, and each after it a
    // degree of latitude (about 111 km) further north: far enough apart that
    // no towns merge or crowd each other off the board (see townSpacing.js)
    let lookups = 0
    mockGetMSALatLon.mockImplementation(async () => ({
      centroidLongitude: '-93.2650',
      centroidLatitude: String(44.9778 + lookups++)
    }))
    mockFetchDataWindow.mockResolvedValue(WINDOW)
    // No main city found unless a test says so: the town goes in the middle
    // of its area, at the coordinates above
    mockFindPrincipalCity.mockResolvedValue(null)
    mockTownPoint.mockReturnValue(null)
    mockAtTownPoint.mockImplementation((site) => site)

    industryStore = useIndustryStore()
    // The industry fetch is the industry store's to test. Stubbed here, the
    // industry data a test seeds is what town setup works from.
    industryStore.useIndustryData = vi.fn(async () => {})
    // So is filling in areas from their counties: every area needs it
    industryStore.areasToFill = vi.fn((msaCodes) => msaCodes)
    industryStore.fillAreas = vi.fn(async () => true)
    townsStore = useTownsStore()
  })

  describe('Initial State', () => {
    it('should start with empty towns array', () => {
      expect(townsStore.towns).toEqual([])
    })

    it('should start with isLoadingIndustry as false', () => {
      expect(townsStore.isLoadingIndustry).toBe(false)
    })

    it('should start with isLoadingPopulation as false', () => {
      expect(townsStore.isLoadingPopulation).toBe(false)
    })

    it('should start with isLoadingCoordinates as false', () => {
      expect(townsStore.isLoadingCoordinates).toBe(false)
    })
  })

  describe('industryCodes', () => {
    it("should give each commodity's code by name, from the towns that make it", () => {
      townsStore.setTowns([
        { name: 'Alpha', industries: [{ name: 'Steel', industry: 3311 }] },
        { name: 'Beta', industries: [{ name: 'Wheat', industry: 1111 }] },
        { name: 'Gamma', industries: [{ name: 'Steel', industry: 3311 }] }
      ])

      expect(Object.fromEntries(townsStore.industryCodes)).toEqual({ Steel: 3311, Wheat: 1111 })
    })

    it('should know no commodity with no towns', () => {
      expect(townsStore.industryCodes.size).toBe(0)
    })
  })

  describe('percentOf', () => {
    it('should give the share done as a whole percentage, rounded down', () => {
      expect(percentOf({ done: 1, total: 3 })).toBe(33)
      expect(percentOf({ done: 2, total: 3 })).toBe(66)
    })

    it('should show 100 only when the step is finished', () => {
      expect(percentOf({ done: 397, total: 399 })).toBe(99)
      expect(percentOf({ done: 399, total: 399 })).toBe(100)
    })

    it('should give null when there is nothing to count', () => {
      expect(percentOf({ done: 0, total: 0 })).toBeNull()
    })
  })

  describe('setupPercent', () => {
    it('should be null with no setup running', () => {
      expect(townsStore.setupPercent).toBeNull()
    })

    it('should follow the industries fetched while jobs by industry come in', async () => {
      oneTownToBuild()
      let seen
      industryStore.useIndustryData = vi.fn(async () => {
        industryStore.progress = { done: 3, total: 12 }
        seen = { step: townsStore.setupStep, percent: townsStore.setupPercent }
      })

      await townsStore.setupTowns('27')

      expect(seen).toEqual({ step: SETUP_STEPS.industry, percent: 25 })
    })

    it('should be null for jobs by county, which has no count', async () => {
      oneTownToBuild()
      industryStore.progress = { done: 12, total: 12 }
      let seen
      industryStore.fillAreas = vi.fn(async () => {
        seen = { step: townsStore.setupStep, percent: townsStore.setupPercent }
        return true
      })

      await townsStore.setupTowns('27')

      expect(seen).toEqual({ step: SETUP_STEPS.counties, percent: null })
    })

    it('should follow the towns placed while they are placed', async () => {
      mockPopulationData.value = [
        { msa_code: '20260', name: 'Duluth, MN-WI', population: '280000', state_code: '27' },
        { msa_code: '33460', name: 'Minneapolis, MN-WI', population: '3600000', state_code: '27' },
        { msa_code: '40340', name: 'Rochester, MN', population: '220000', state_code: '27' },
        { msa_code: '41060', name: 'St. Cloud, MN', population: '200000', state_code: '27' }
      ]
      const seen = []
      mockGetMSALatLon.mockImplementation(async () => {
        seen.push(townsStore.setupPercent)
        return { centroidLongitude: '-93.2650', centroidLatitude: '44.9778' }
      })

      await townsStore.setupTowns('27')

      expect(seen).toEqual([0, 25, 50, 75])
      expect(townsStore.setupMessage).toBe('')
    })
  })

  /** Sets the stubbed lookups up to build one town, Duluth */
  function oneTownToBuild() {
    mockPopulationData.value = [
      { msa_code: '20260', name: 'Duluth, MN-WI', population: '280000', state_code: '27' }
    ]
  }

  describe('setupTowns with cached data', () => {
    it('should use cached town sites built for the same data window', async () => {
      await writeCache('townSites_27', { dataWindow: WINDOW, sites: [CACHED_SITE] })

      await townsStore.setupTowns('27')

      expect(msaCodes(townsStore.towns)).toEqual(['12345'])
      // A town made from its site, with its size and industries
      expect(townsStore.towns[0]).toMatchObject({ ...CACHED_SITE, size: 'large' })
      expect(townsStore.dataWindow).toEqual(WINDOW)
      expect(mockFetchPopulationData).not.toHaveBeenCalled()
      expect(mockGetMSALatLon).not.toHaveBeenCalled()
      expect(mockFindPrincipalCity).not.toHaveBeenCalled()
    })

    it('should fail, blaming the board, when none of its towns are on it', async () => {
      await writeCache('townSites_27', { dataWindow: WINDOW, sites: [CACHED_SITE] })
      // A board in the sea off Florida, nowhere near Minneapolis
      const farAway = {
        type: 'Feature',
        properties: { NAME: 'Nowhere' },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-80, 20],
              [-79, 20],
              [-79, 21],
              [-80, 21],
              [-80, 20]
            ]
          ]
        }
      }

      await townsStore.setupTowns('27', farAway)

      expect(townsStore.towns).toEqual([])
      expect(townsStore.error).toMatch(/None of the towns/)
      expect(townsStore.failedSource).toBe('board')
    })

    it("should fill in the cached towns' areas the jobs data has no numbers for", async () => {
      await writeCache('townSites_27', { dataWindow: WINDOW, sites: [CACHED_SITE] })

      await townsStore.setupTowns('27')

      expect(industryStore.fillAreas).toHaveBeenCalledWith('27', WINDOW, ['12345'])
    })

    it('should build the towns again once the data window has moved on', async () => {
      await writeCache('townSites_27', EARLIER_CACHE)
      oneTownToBuild()

      await townsStore.setupTowns('27')

      expect(industryStore.useIndustryData).toHaveBeenCalledWith('27', WINDOW)
      expect(townsStore.towns.map((town) => town.msa)).toEqual(['20260'])
      expect(townsStore.dataWindow).toEqual(WINDOW)
    })

    it("should cache the new towns' sites with the window they were built for", async () => {
      oneTownToBuild()

      await townsStore.setupTowns('27')

      expect(await cachedTowns()).toEqual({
        dataWindow: WINDOW,
        sites: [
          {
            msa: '20260',
            fullName: 'Duluth',
            name: 'Duluth',
            stateCode: '27',
            population: 280000,
            lon: -93.265,
            lat: 44.9778
          }
        ]
      })
    })

    it('should keep playing the cached towns when the new ones come out empty', async () => {
      // The window has moved on, but every lookup for the new towns failed
      await writeCache('townSites_27', EARLIER_CACHE)

      await townsStore.setupTowns('27')

      expect(msaCodes(townsStore.towns)).toEqual(['12345'])
      expect(townsStore.dataWindow).toEqual(EARLIER_WINDOW)
      expect(townsStore.error).toBeNull()
      expect(await cachedTowns()).toEqual(EARLIER_CACHE)
    })

    it('should keep playing the cached towns when the population fetch fails', async () => {
      await writeCache('townSites_27', EARLIER_CACHE)
      oneTownToBuild()
      mockFetchPopulationData.mockRejectedValue(new Error('Census API error'))

      await townsStore.setupTowns('27')

      expect(msaCodes(townsStore.towns)).toEqual(['12345'])
      expect(townsStore.error).toBeNull()
    })

    it('should report an error when no towns can be built and none are cached', async () => {
      await townsStore.setupTowns('27')

      expect(townsStore.towns).toEqual([])
      expect(townsStore.error).toMatch(/towns/)
      expect(townsStore.failedSource).toBe('census')
      expect(await cachedTowns()).toBeUndefined()
    })

    it("should fetch population for the data window's years", async () => {
      await townsStore.setupTowns('27')

      expect(mockUseCensus).toHaveBeenCalledWith('27', WINDOW)
    })
  })

  describe('setupTowns when the data window cannot be looked up', () => {
    beforeEach(() => {
      mockFetchDataWindow.mockRejectedValue(new Error('QWI year lookup failed: 500'))
    })

    it('should play with the cached towns, whatever window they were built for', async () => {
      await writeCache('townSites_27', EARLIER_CACHE)

      await townsStore.setupTowns('27')

      expect(msaCodes(townsStore.towns)).toEqual(['12345'])
      expect(townsStore.dataWindow).toEqual(EARLIER_WINDOW)
      expect(townsStore.error).toBeNull()
      expect(mockFetchPopulationData).not.toHaveBeenCalled()
      // The industries come from the cache too, whatever window it was for
      expect(industryStore.useIndustryData).toHaveBeenCalledWith('27', EARLIER_WINDOW, {
        anyWindow: true
      })
    })

    it('should report an error when nothing is cached', async () => {
      await townsStore.setupTowns('27')

      expect(townsStore.error).toMatch(/Census Bureau/)
      expect(townsStore.failedSource).toBe('census')
      expect(townsStore.towns).toEqual([])
      expect(industryStore.useIndustryData).not.toHaveBeenCalled()
      expect(mockFetchPopulationData).not.toHaveBeenCalled()
    })

    it('should clear the error when setup is tried again and works', async () => {
      await townsStore.setupTowns('27')
      mockFetchDataWindow.mockResolvedValue(WINDOW)
      oneTownToBuild()

      await townsStore.setupTowns('27')

      expect(townsStore.error).toBeNull()
      expect(townsStore.dataWindow).toEqual(WINDOW)
    })
  })

  describe('setupTowns from a prebuilt board', () => {
    it('should play the cached towns for the years they were built for, asking nothing', async () => {
      // A prebuilt board's data, put in the cache just before
      await writeCache('townSites_27', EARLIER_CACHE)

      await townsStore.setupTowns('27', null, { fromCache: true })

      expect(msaCodes(townsStore.towns)).toEqual(['12345'])
      expect(townsStore.dataWindow).toEqual(EARLIER_WINDOW)
      expect(townsStore.error).toBeNull()
      expect(mockFetchDataWindow).not.toHaveBeenCalled()
      expect(mockFetchPopulationData).not.toHaveBeenCalled()
      expect(industryStore.useIndustryData).toHaveBeenCalledWith('27', EARLIER_WINDOW, {
        anyWindow: true
      })
    })

    it('should report an error when a state has nothing cached', async () => {
      await townsStore.setupTowns('27', null, { fromCache: true })

      expect(townsStore.error).not.toBeNull()
      expect(townsStore.towns).toEqual([])
      expect(mockFetchDataWindow).not.toHaveBeenCalled()
      // The board file let setup down, not the Census Bureau, which was never asked
      expect(townsStore.failedSource).toBe('prebuilt')
    })
  })

  describe('setupTowns loading states', () => {
    it('should set isLoadingIndustry to true during industry fetch', async () => {
      const loadingStates = []

      // Mock industry store's useIndustryData
      const originalFn = industryStore.useIndustryData
      industryStore.useIndustryData = vi.fn(async () => {
        loadingStates.push({ industry: townsStore.isLoadingIndustry })
      })

      await townsStore.setupTowns('27')

      expect(loadingStates[0].industry).toBe(true)
      expect(townsStore.isLoadingIndustry).toBe(false)

      industryStore.useIndustryData = originalFn
    })

    it('should set isLoadingPopulation to true during population fetch', async () => {
      const loadingStates = []

      mockFetchPopulationData.mockImplementation(async () => {
        loadingStates.push({ population: townsStore.isLoadingPopulation })
      })

      await townsStore.setupTowns('27')

      expect(loadingStates[0].population).toBe(true)
      expect(townsStore.isLoadingPopulation).toBe(false)
    })

    it('should set isLoadingCoordinates to true during coordinate fetch', async () => {
      mockPopulationData.value = [
        { msa_code: '12345', name: 'Minneapolis, MN', population: '400000', state_code: '27' }
      ]

      const loadingStates = []
      mockGetMSALatLon.mockImplementation(async () => {
        loadingStates.push({ coordinates: townsStore.isLoadingCoordinates })
        return { centroidLongitude: '-93.0', centroidLatitude: '44.9' }
      })

      await townsStore.setupTowns('27')

      expect(loadingStates[0].coordinates).toBe(true)
      expect(townsStore.isLoadingCoordinates).toBe(false)
    })
  })

  describe('setupTowns error handling', () => {
    it('should handle industry fetch errors gracefully', async () => {
      const originalFn = industryStore.useIndustryData
      industryStore.useIndustryData = vi.fn(async () => {
        throw new Error('Industry API error')
      })

      // Should not throw
      await townsStore.setupTowns('27')

      expect(townsStore.isLoadingIndustry).toBe(false)
      expect(townsStore.towns).toEqual([])

      industryStore.useIndustryData = originalFn
    })

    it('should handle population fetch errors gracefully', async () => {
      mockFetchPopulationData.mockRejectedValue(new Error('Census API error'))

      // Should not throw
      await townsStore.setupTowns('27')

      expect(townsStore.isLoadingPopulation).toBe(false)
      expect(townsStore.towns).toEqual([])
    })

    it('should handle coordinate fetch errors and continue to next MSA', async () => {
      mockPopulationData.value = [
        { msa_code: '12345', name: 'Minneapolis, MN', population: '400000', state_code: '27' },
        { msa_code: '12346', name: 'St. Paul, MN', population: '300000', state_code: '27' }
      ]

      let callCount = 0
      mockGetMSALatLon.mockImplementation(async () => {
        callCount++
        if (callCount === 1) {
          throw new Error('TigerWeb API error')
        }
        return { centroidLongitude: '-93.0', centroidLatitude: '44.9' }
      })

      await townsStore.setupTowns('27')

      expect(townsStore.isLoadingCoordinates).toBe(false)
      // Should have one town (the second one that didn't error)
      expect(townsStore.towns.length).toBe(1)
      expect(townsStore.towns[0].msa).toBe('12346')
    })
  })

  describe('setupTowns when some lookups fail', () => {
    // Two towns to build: Duluth and Rochester
    beforeEach(() => {
      mockPopulationData.value = [
        { msa_code: '20260', name: 'Duluth, MN-WI', population: '280000', state_code: '27' },
        { msa_code: '40340', name: 'Rochester, MN', population: '220000', state_code: '27' }
      ]
    })

    /** Coordinates for Rochester; Duluth's lookup does what `duluth` does */
    function lookUpDuluth(duluth) {
      mockGetMSALatLon.mockImplementation(async (msaCode) =>
        msaCode === '20260' ? duluth() : { centroidLongitude: '-92.5', centroidLatitude: '44.0' }
      )
    }

    it('should play without a town whose lookup failed, and not cache the towns', async () => {
      await writeCache('townSites_27', EARLIER_CACHE)
      lookUpDuluth(() => {
        throw new Error('TIGERweb lookup failed: 500')
      })

      await townsStore.setupTowns('27')

      expect(townsStore.towns.map((town) => town.msa)).toEqual(['40340'])
      expect(townsStore.dataWindow).toEqual(WINDOW)
      expect(townsStore.error).toBeNull()
      // The cache keeps the last complete build
      expect(await cachedTowns()).toEqual(EARLIER_CACHE)
    })

    it('should leave out a town TIGERweb does not have, and still cache the towns', async () => {
      // A lookup that finds nothing once made a town with no coordinates
      lookUpDuluth(() => false)

      await townsStore.setupTowns('27')

      expect(townsStore.towns.map((town) => town.msa)).toEqual(['40340'])
      expect(townsStore.towns.every((town) => Number.isFinite(town.lon))).toBe(true)
      expect((await cachedTowns()).sites).toHaveLength(1)
    })

    it('should leave out a town whose lookup was turned down, and still cache the towns', async () => {
      // It would be turned down again next game
      lookUpDuluth(() => {
        throw new RequestError('TIGERweb query failed: 400 Failed to execute query.', 400)
      })

      await townsStore.setupTowns('27')

      expect(townsStore.towns.map((town) => town.msa)).toEqual(['40340'])
      expect((await cachedTowns()).sites).toHaveLength(1)
    })

    it('should play without an industry whose fetch failed, and not cache the towns', async () => {
      industryStore.useIndustryData = vi.fn(async () => {
        industryStore.failedIndustries = [111]
      })

      await townsStore.setupTowns('27')

      expect(townsStore.towns).toHaveLength(2)
      expect(await cachedTowns()).toBeUndefined()
    })
  })

  describe('setupTowns error messages', () => {
    it('should tell the player to check their connection when Census cannot be reached', async () => {
      mockFetchDataWindow.mockRejectedValue(new Error('Network error'))

      await townsStore.setupTowns('27')

      expect(townsStore.error).toMatch(/jobs data/)
      expect(townsStore.error).toMatch(/Check your connection/)
    })

    it('should not blame the connection when Census turns the request down', async () => {
      mockFetchDataWindow.mockRejectedValue(new RequestError('QWI year lookup failed: 400', 400))

      await townsStore.setupTowns('27')

      expect(townsStore.error).toMatch(/turned down/)
      expect(townsStore.error).toMatch(/error 400/)
      expect(townsStore.error).not.toMatch(/connection/)
    })

    it('should say so when the population request is turned down', async () => {
      oneTownToBuild()
      mockFetchPopulationData.mockRejectedValue(
        new RequestError('ACS population request failed: 400', 400)
      )

      await townsStore.setupTowns('27')

      expect(townsStore.error).toMatch(/population/)
      expect(townsStore.error).toMatch(/turned down/)
    })

    it('should tell the player to check their connection when the population fetch fails', async () => {
      oneTownToBuild()
      mockFetchPopulationData.mockRejectedValue(new Error('Network error'))

      await townsStore.setupTowns('27')

      expect(townsStore.error).toMatch(/population/)
      expect(townsStore.error).toMatch(/Check your connection/)
    })
  })

  describe('setupTowns data processing', () => {
    beforeEach(() => {
      // Setup industry store with test data
      industryStore.employmentData.push({
        industry: 111,
        category: 'Farm',
        meanEmp: { 12345: 1000, 12346: 500, 12347: 100 }
      })
      industryStore.industries.push({
        naics_code: 111,
        label: 'Agriculture',
        national_share: 0.001
      })
      industryStore.totalJobs = { 12345: 2000000, 12346: 10000, 12347: 50000 }

      mockPopulationData.value = [
        {
          msa_code: '12345',
          name: 'Minneapolis-St. Paul, MN',
          population: '3000000',
          state_code: '27'
        },
        { msa_code: '12346', name: 'Rochester, MN', population: '200000', state_code: '27' },
        { msa_code: '12347', name: 'Duluth, MN', population: '50000', state_code: '27' }
      ]
    })

    it("should make a town of an area with people but no jobs in the game's industries", async () => {
      // No jobs in any of the game's industries
      mockPopulationData.value.push({
        msa_code: '99999',
        name: 'Nantucket, MA',
        population: '14000',
        state_code: '27'
      })

      await townsStore.setupTowns('27')

      const nantucket = townsStore.towns.find((t) => t.msa === '99999')
      expect(nantucket.industries).toEqual([])
    })

    it("should fill in the new towns' areas the jobs data has no numbers for", async () => {
      await townsStore.setupTowns('27')

      expect(industryStore.fillAreas).toHaveBeenCalledWith('27', WINDOW, [
        '12345',
        '12346',
        '12347'
      ])
    })

    it('should skip filling in areas when every area has jobs data', async () => {
      industryStore.areasToFill = vi.fn(() => [])

      await townsStore.setupTowns('27')

      expect(industryStore.fillAreas).not.toHaveBeenCalled()
    })

    it('should give a town an industry it has far more jobs in than an average town', async () => {
      // Rochester: 500 of 10,000 jobs, against 10 in an average town of its
      // size. Minneapolis has fewer than average; Duluth, too few more.
      await townsStore.setupTowns('27')

      const made = (msa) =>
        townsStore.towns.find((t) => t.msa === msa).industries.map(({ name }) => name)
      expect(made('12346')).toEqual(['Agriculture'])
      expect(made('12345')).toEqual(['Tourism'])
      expect(made('12347')).toEqual([])
    })

    it("should leave out an industry without its share of the country's jobs", async () => {
      industryStore.industries[0].national_share = null
      vi.spyOn(console, 'warn').mockImplementation(() => {})

      await townsStore.setupTowns('27')

      const makers = townsStore.towns.filter((t) =>
        t.industries.some((i) => i.name === 'Agriculture')
      )
      expect(makers).toEqual([])
      expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/no national share/))
    })

    it('should parse full name correctly from MSA name', async () => {
      await townsStore.setupTowns('27')

      const minneapolis = townsStore.towns.find((t) => t.msa === '12345')
      expect(minneapolis.fullName).toBe('Minneapolis-St. Paul')
    })

    it('should parse short name correctly from MSA name', async () => {
      await townsStore.setupTowns('27')

      const minneapolis = townsStore.towns.find((t) => t.msa === '12345')
      expect(minneapolis.name).toBe('Minneapolis')
    })

    it('should give every town a size', async () => {
      await townsStore.setupTowns('27')

      // All towns should have a size property
      townsStore.towns.forEach((town) => {
        expect(['small', 'medium', 'large']).toContain(town.size)
      })
    })

    it('should assign largest town as large', async () => {
      await townsStore.setupTowns('27')

      // Minneapolis with 3M population should be classified as large
      const minneapolis = townsStore.towns.find((t) => t.msa === '12345')
      expect(minneapolis.size).toBe('large')
    })

    it('should assign Tourism to the biggest town', async () => {
      await townsStore.setupTowns('27')

      const minneapolis = townsStore.towns.find((t) => t.msa === '12345')
      expect(minneapolis.industries).toEqual([{ name: 'Tourism', industry: 9999 }])
    })

    it('should initialize towns with empty industries array', async () => {
      // Remove industry data to test base initialization
      industryStore.employmentData.length = 0
      industryStore.industries.length = 0

      await townsStore.setupTowns('27')

      // All towns should have an industries array (the biggest has Tourism)
      townsStore.towns.forEach((town) => {
        expect(Array.isArray(town.industries)).toBe(true)
      })
    })

    it('should parse coordinates correctly', async () => {
      mockGetMSALatLon.mockResolvedValue({
        centroidLongitude: '-93.2650',
        centroidLatitude: '44.9778'
      })

      await townsStore.setupTowns('27')

      const town = townsStore.towns[0]
      expect(town.lon).toBe(-93.265)
      expect(town.lat).toBe(44.9778)
    })
  })

  describe('placing towns', () => {
    beforeEach(() => {
      mockPopulationData.value = [
        {
          msa_code: '14460',
          name: 'Boston-Cambridge-Newton, MA-NH Metro Area (part); Massachusetts',
          population: '4468755',
          state_code: '25'
        },
        {
          msa_code: '39300',
          name: 'Providence-Warwick, RI-MA Metro Area (part); Massachusetts',
          population: '578436',
          state_code: '25'
        }
      ]
      mockFindPrincipalCity.mockImplementation(async (name) =>
        name.startsWith('Boston')
          ? { lon: -71.0135, lat: 42.3327, name: 'Boston', stateFips: '25' }
          : { lon: -71.4188, lat: 41.823, name: 'Providence', stateFips: '44' }
      )
    })

    /** A box around eastern Massachusetts, leaving Providence just outside */
    const easternMassachusetts = {
      type: 'Feature',
      properties: { NAME: 'Massachusetts', STATE: '25' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-72, 41.9],
            [-70, 41.9],
            [-70, 42.9],
            [-72, 42.9],
            [-72, 41.9]
          ]
        ]
      }
    }

    it('should put a town at its main city, not the middle of its area', async () => {
      await townsStore.setupTowns('25')

      const boston = townsStore.towns.find((town) => town.msa === '14460')
      expect(boston).toMatchObject({ name: 'Boston', lon: -71.0135, lat: 42.3327 })
      expect(mockGetMSALatLon).not.toHaveBeenCalledWith('14460')
    })

    it("should give a town its main city's state", async () => {
      await townsStore.setupTowns('25')

      // Counted in Massachusetts, but Providence is in Rhode Island
      expect(townsStore.towns.find((town) => town.msa === '39300').stateCode).toBe('44')
    })

    it('should leave off the board a town whose main city is outside it', async () => {
      await townsStore.setupTowns('25', easternMassachusetts)

      expect(msaCodes(townsStore.towns)).toEqual(['14460'])
    })

    it('should keep a town left off the board in the cache, for a board it is on', async () => {
      await townsStore.setupTowns('25', easternMassachusetts)

      expect((await readCache('townSites_25')).sites.map((site) => site.msa)).toEqual([
        '14460',
        '39300'
      ])
    })

    it('should put a town in the middle of its area when its main city cannot be found', async () => {
      mockFindPrincipalCity.mockResolvedValue(null)

      await townsStore.setupTowns('25')

      expect(townsStore.towns[0]).toMatchObject({ lon: -93.265, lat: 44.9778 })
      expect(mockGetMSALatLon).toHaveBeenCalledWith('14460')
    })

    it("should name a town after its main city's own name", async () => {
      mockPopulationData.value = [
        {
          msa_code: '49180',
          name: 'Winston-Salem, NC Metro Area',
          population: '690000',
          state_code: '37'
        }
      ]
      mockFindPrincipalCity.mockResolvedValue({
        lon: -80.26,
        lat: 36.1,
        name: 'Winston-Salem',
        stateFips: '37'
      })

      await townsStore.setupTowns('37')

      expect(townsStore.towns[0].name).toBe('Winston-Salem')
    })
  })

  describe('towns in the table of town points', () => {
    /** California, as the game's own outlines draw it */
    const california = JSON.parse(
      readFileSync('public/data/us-states.geojson', 'utf8')
    ).features.find(({ properties }) => properties.STATE === '06')

    /** Where the Census Bureau puts San Francisco: out by the Farallon Islands */
    const atSea = { lon: -123.0322294, lat: 37.7272391, name: 'San Francisco', stateFips: '06' }

    /** Expects San Francisco on the board, within a kilometer or two of City Hall */
    function expectDowntown() {
      const town = townsStore.towns.find(({ msa }) => msa === '41860')
      expect(town).toMatchObject({ name: 'San Francisco', stateCode: '06' })
      expect(distance([town.lon, town.lat], [-122.4193, 37.7793])).toBeLessThan(2)
    }

    beforeEach(async () => {
      // The game's own table
      const table = await vi.importActual('@/composables/setup/townPoints')
      mockTownPoint.mockImplementation(table.townPoint)
      mockAtTownPoint.mockImplementation(table.atTownPoint)
      mockPopulationData.value = [
        {
          msa_code: '41860',
          name: 'San Francisco-Oakland-Fremont, CA Metro Area',
          population: '4600000',
          state_code: '06'
        }
      ]
      mockFindPrincipalCity.mockResolvedValue(atSea)
    })

    it('should put San Francisco downtown, on the California board (#180)', async () => {
      await townsStore.setupTowns('06', california)

      expectDowntown()
    })

    it('should place a town in the table without looking it up', async () => {
      await townsStore.setupTowns('06', california)

      expect(mockFindPrincipalCity).not.toHaveBeenCalled()
      expect(mockGetMSALatLon).not.toHaveBeenCalled()
    })

    it('should move a town cached at its old point before judging if it is on the board', async () => {
      const { lon, lat, name, stateFips } = atSea
      const site = { msa: '41860', fullName: name, name, stateCode: stateFips, population: 4600000 }
      await writeCache('townSites_06', { dataWindow: WINDOW, sites: [{ ...site, lon, lat }] })

      await townsStore.setupTowns('06', california)

      expectDowntown()
    })

    it('should move cached towns when the data window cannot be looked up', async () => {
      const { lon, lat, name, stateFips } = atSea
      const site = { msa: '41860', fullName: name, name, stateCode: stateFips, population: 4600000 }
      await writeCache('townSites_06', { dataWindow: WINDOW, sites: [{ ...site, lon, lat }] })
      mockFetchDataWindow.mockRejectedValue(new Error('down'))

      await townsStore.setupTowns('06', california)

      expectDowntown()
    })
  })

  describe('boards of several states', () => {
    // Massachusetts and New Hampshire: Boston's area reaches into both, and
    // each has a town of its own
    const PEOPLE = {
      25: [
        {
          msa_code: '14460',
          name: 'Boston-Cambridge-Newton, MA-NH',
          population: '4400000',
          state_code: '25'
        },
        { msa_code: '49340', name: 'Worcester, MA', population: '860000', state_code: '25' }
      ],
      33: [
        {
          msa_code: '14460',
          name: 'Boston-Cambridge-Newton, MA-NH',
          population: '100000',
          state_code: '33'
        },
        { msa_code: '31700', name: 'Manchester-Nashua, NH', population: '420000', state_code: '33' }
      ]
    }

    beforeEach(() => {
      // Each state's population, as asked for
      mockFetchPopulationData.mockImplementation(async () => {
        mockPopulationData.value = PEOPLE[mockUseCensus.mock.lastCall[0]]
      })
      // Each state's jobs: Boston's area has some in both
      industryStore.useIndustryData = vi.fn(async (state) => {
        industryStore.industries = [
          { naics_code: 111, label: 'Grain', category: 'Farm', national_share: 0.001 }
        ]
        industryStore.employmentData = [
          {
            industry: 111,
            category: 'Farm',
            meanEmp: state === '25' ? { 14460: 900, 49340: 300 } : { 14460: 100, 31700: 400 }
          }
        ]
        industryStore.totalJobs =
          state === '25' ? { 14460: 50000, 49340: 10000 } : { 14460: 5000, 31700: 20000 }
      })
    })

    it("should make one town of an area in both states, with both parts' people", async () => {
      await townsStore.setupTowns(['25', '33'])

      expect(msaCodes(townsStore.towns).sort()).toEqual(['14460', '31700', '49340'])
      expect(townsStore.towns.find((t) => t.msa === '14460').population).toBe(4500000)
    })

    it("should add up an area's jobs from both states", async () => {
      await townsStore.setupTowns(['25', '33'])

      expect(industryStore.employmentData[0].meanEmp).toEqual({
        14460: 1000,
        49340: 300,
        31700: 400
      })
      expect(industryStore.totalJobs).toEqual({ 14460: 55000, 49340: 10000, 31700: 20000 })
    })

    it("should give the board's towns industries from both states' jobs", async () => {
      await townsStore.setupTowns(['25', '33'])

      expect(industryStore.employmentData[0].category).toBe('Farm')
      const makers = townsStore.towns.filter((t) => t.industries.some((i) => i.name === 'Grain'))
      expect(makers.length).toBeGreaterThan(0)
    })

    it('should play each state from its own latest years, and the board from the earliest', async () => {
      mockFetchDataWindow.mockImplementation(async (state) =>
        state === '33' ? EARLIER_WINDOW : WINDOW
      )

      await townsStore.setupTowns(['25', '33'])

      expect(industryStore.useIndustryData).toHaveBeenCalledWith('25', WINDOW)
      expect(industryStore.useIndustryData).toHaveBeenCalledWith('33', EARLIER_WINDOW)
      // The land cover is drawn from the board's window
      expect(townsStore.dataWindow).toEqual(EARLIER_WINDOW)
    })

    it('should look up an area in two of the states once', async () => {
      await townsStore.setupTowns(['25', '33'])

      const bostonLookups = mockGetMSALatLon.mock.calls.filter(([msa]) => msa === '14460')
      expect(bostonLookups).toHaveLength(1)
    })

    it('should play a state from its cache when its years cannot be looked up, and the rest as usual', async () => {
      // Away from Boston, which the first lookup puts at the cached site's
      // spot: a small town there would be too close to it to stay
      await writeCache('townSites_33', {
        dataWindow: EARLIER_WINDOW,
        sites: [{ ...CACHED_SITE, msa: '31700', stateCode: '33', lat: 40 }]
      })
      mockFetchDataWindow.mockImplementation(async (state) => {
        if (state === '33') throw new Error('QWI year lookup failed: 500')
        return WINDOW
      })

      await townsStore.setupTowns(['25', '33'])

      expect(townsStore.error).toBeNull()
      expect(msaCodes(townsStore.towns).sort()).toEqual(['14460', '31700', '49340'])
    })

    it("should keep each state's sites in its own cache", async () => {
      await townsStore.setupTowns(['25', '33'])

      expect((await readCache('townSites_25')).sites.map((site) => site.msa)).toEqual([
        '14460',
        '49340'
      ])
      expect((await readCache('townSites_33')).sites.map((site) => site.msa)).toEqual([
        '14460',
        '31700'
      ])
    })

    it('should give up, naming the state, when one state has no towns and none cached', async () => {
      PEOPLE[33] = []
      try {
        await townsStore.setupTowns(['25', '33'])
      } finally {
        PEOPLE[33] = [
          {
            msa_code: '14460',
            name: 'Boston-Cambridge-Newton, MA-NH',
            population: '100000',
            state_code: '33'
          },
          {
            msa_code: '31700',
            name: 'Manchester-Nashua, NH',
            population: '420000',
            state_code: '33'
          }
        ]
      }

      expect(townsStore.towns).toEqual([])
      expect(townsStore.error).toMatch(/New Hampshire's towns/)
    })
  })

  describe('spacing towns out', () => {
    // A 10 km speed unit, so towns closer than 4 speed units are within 40 km
    let restoreSpeedUnit
    beforeEach(() => {
      restoreSpeedUnit = pinSpeedUnit(10)
      // Raleigh and Durham, about 33 km apart; Cary, a small town about 13
      // km from Raleigh; and Wilmington, far off. Four towns make one major
      // city and one medium town.
      mockPopulationData.value = [
        { msa_code: '39580', name: 'Raleigh-Cary, NC', population: '1500000', state_code: '37' },
        {
          msa_code: '20500',
          name: 'Durham-Chapel Hill, NC',
          population: '600000',
          state_code: '37'
        },
        { msa_code: '48900', name: 'Wilmington, NC', population: '300000', state_code: '37' },
        { msa_code: '99901', name: 'Cary, NC', population: '50000', state_code: '37' }
      ]
      const cities = {
        Raleigh: { lon: -78.64, lat: 35.78 },
        Durham: { lon: -78.9, lat: 35.99 },
        Wilmington: { lon: -77.89, lat: 34.21 },
        Cary: { lon: -78.78, lat: 35.79 }
      }
      mockFindPrincipalCity.mockImplementation(async (name) => {
        const city = name.split(/[-,]/)[0]
        return { ...cities[city], name: city, stateFips: '37' }
      })
      // Computers: Durham has far more jobs in them than an average town;
      // Raleigh has none
      industryStore.industries.push({ naics_code: 3341, label: 'Computers', national_share: 0.001 })
      industryStore.employmentData.push({
        industry: 3341,
        category: 'Machinery',
        meanEmp: { 20500: 2000 }
      })
      industryStore.totalJobs = { 39580: 100000, 20500: 20000, 48900: 30000, 99901: 5000 }
    })
    afterEach(() => restoreSpeedUnit())

    it('should make one town of a major and a medium city too close together', async () => {
      await townsStore.setupTowns('37')

      const merged = townsStore.towns.find((town) => town.msa === '39580')
      expect(merged).toMatchObject({ name: 'Raleigh-Durham', population: 2100000, size: 'large' })
      expect(msaCodes(townsStore.towns)).not.toContain('20500')
    })

    describe('with a second major city', () => {
      // Two major cities and one medium town of the five, one of the major
      // cities to have Tourism, whatever the game's settings say today
      let settings
      beforeEach(() => {
        settings = { sizes: { ...townSizeConfig }, tourismShare: townIndustryConfig.tourismShare }
        Object.assign(townSizeConfig, { largeShare: 0.4, mediumShare: 0.2 })
        townIndustryConfig.tourismShare = 2 / 7
      })
      afterEach(() => {
        Object.assign(townSizeConfig, settings.sizes)
        townIndustryConfig.tourismShare = settings.tourismShare
      })

      /**
       * Sets the board up with Charlotte on it, far from the others.
       * @param {number} population - Charlotte's people
       * @returns {Promise<Object>} What each town makes, by its name
       */
      async function setupWithCharlotte(population) {
        mockPopulationData.value.push({
          msa_code: '16740',
          name: 'Charlotte, NC',
          population: String(population),
          state_code: '37'
        })
        const findOthers = mockFindPrincipalCity.getMockImplementation()
        mockFindPrincipalCity.mockImplementation(async (name, ...rest) =>
          name.startsWith('Charlotte')
            ? { lon: -80.84, lat: 35.23, name: 'Charlotte', stateFips: '37' }
            : findOthers(name, ...rest)
        )

        await townsStore.setupTowns('37')

        return Object.fromEntries(
          townsStore.towns.map(({ name, industries }) => [name, industries.map((i) => i.name)])
        )
      }

      it("should give a merged town its industries from both cities' jobs", async () => {
        const made = await setupWithCharlotte(3000000)

        expect(made.Charlotte).toEqual(['Tourism'])
        expect(made['Raleigh-Durham']).toEqual(['Computers'])
      })

      it('should rank a merged town for Tourism by its combined people', async () => {
        // Charlotte is bigger than Raleigh, but not than Raleigh and Durham together
        const made = await setupWithCharlotte(2000000)

        expect(made['Raleigh-Durham']).toEqual(['Tourism'])
        expect(made.Charlotte).toEqual([])
      })
    })

    it('should leave off the board a small town too close to another', async () => {
      await townsStore.setupTowns('37')

      // Wilmington is promoted to medium in Durham's place
      expect(townsStore.towns.map(({ name, size }) => [name, size])).toEqual([
        ['Raleigh-Durham', 'large'],
        ['Wilmington', 'medium']
      ])
    })
  })

  describe('mergeSites', () => {
    it('should make one site of an area from two states, and leave the rest alone', () => {
      const sites = mergeSites([
        { msa: '1', name: 'Boston', population: 10, lat: 42.3 },
        { msa: '2', name: 'Worcester', population: 5, lat: 42.2 },
        { msa: '1', name: 'Boston', population: 3, lat: 42.3 }
      ])

      expect(sites).toEqual([
        { msa: '1', name: 'Boston', population: 13, lat: 42.3 },
        { msa: '2', name: 'Worcester', population: 5, lat: 42.2 }
      ])
    })
  })

  describe('dropUnreachableTowns', () => {
    let restoreSpeedUnit

    beforeEach(() => {
      // A bridge may span 3 cells of the island board (see islandBoard.js)
      restoreSpeedUnit = pinSpeedUnit(ISLAND_SPEED_UNIT_KM)
      useGridStore().setGrid(makeIslandGrid(), null)
    })

    afterEach(() => restoreSpeedUnit())

    it('leaves off the board the towns across water too wide to bridge', async () => {
      townsStore.setTowns(Object.values(makeIslandTowns()))
      await townsStore.dropUnreachableTowns()
      expect(townsStore.towns.map(({ name }) => name)).toEqual(['West', 'Middle', 'East', 'Near'])
    })

    it('keeps every town when track can reach them all', async () => {
      const { West, East, Near } = makeIslandTowns()
      townsStore.setTowns([West, East, Near])
      await townsStore.dropUnreachableTowns()
      expect(townsStore.towns.map(({ name }) => name)).toEqual(['West', 'East', 'Near'])
    })

    it('tells the setup screen what it is doing while it works, and clears it after', async () => {
      townsStore.setTowns(Object.values(makeIslandTowns()))
      const dropping = townsStore.dropUnreachableTowns()
      expect(townsStore.setupStep).toBe(SETUP_STEPS.reaching)
      expect(townsStore.setupMessage).toBe('Finding the towns track can reach…')

      await dropping
      expect(townsStore.setupStep).toBe('')
      expect(townsStore.setupMessage).toBe('')
    })
  })
})
