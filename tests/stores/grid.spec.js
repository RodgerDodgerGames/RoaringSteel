/**
 * Grid Store Tests
 *
 * Tests for the grid store including:
 * - Initial state
 * - Loading state transitions
 * - Progress reporting
 * - Error handling and surfacing
 * - Which cells are kept
 * - Kept grids, and the land cover year each was drawn from
 * - Finding a saved game's grid again
 */

import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest'

// Create hoisted mocks that can be configured per test. Each source is
// planned (how many requests) and then fetched; the fetches are what the
// tests script.
const mockFetchElevations = vi.hoisted(() => vi.fn())
const mockFetchLandCover = vi.hoisted(() => vi.fn())
const mockPlanElevations = vi.hoisted(() => vi.fn())
const mockPlanLandCover = vi.hoisted(() => vi.fn())
const mockLandCoverYearFor = vi.hoisted(() => vi.fn())

// Mock dependencies before any imports
vi.mock('@/composables/setup/useElevationTiles', () => ({
  useElevationTiles: () => ({ planElevations: mockPlanElevations })
}))

vi.mock('@/composables/setup/useLandCoverAPI', () => ({
  useLandCoverAPI: () => ({
    landCoverYearFor: mockLandCoverYearFor,
    planLandCover: mockPlanLandCover
  })
}))

// Cells 0.1 degrees a side, taken to be 10 km each way
vi.mock('@/composables/setup/useMapSupport', () => ({
  metersToLatitudeDegrees: () => 0.1,
  metersToLongitudeDegrees: () => 0.1,
  latitudeDegreesToMeters: (degrees) => degrees * 100000,
  longitudeDegreesToMeters: (degrees) => degrees * 100000
}))

// Import store after mocks are set up
import { useGridStore } from '@/stores/grid'
import { nlcdCostMap } from '@/config/nlcd'
import { RequestError } from '@/composables/utils'
import { getGrid, getGridYears, putGrid } from '@/composables/database'
import { BOARD_BUILD_VERSION } from '@/composables/setup/boardFile'
import { makeTestGrid, cellsOf } from '../utils/testGrid'
import { boardFile, FILE, FILE_GRID, KEY, serveBoards } from '../utils/testBoardFile'
import { useWaterStore } from '@/stores/water'
import { waterData, lake } from '../utils/testWater'

/**
 * Bounds are named by the cell count they produce with the mocked 0.1-degree
 * cell size, because that is the only property the tests care about and it is
 * not obvious from the numbers. `[-95, 44, -94.9, 44.1]` looks like a 1x1 grid
 * but floating point makes it 1 row x 0 cols, which silently generates nothing.
 */
const BOUNDS_2_CELLS = [-95, 44, -94.8, 44.1] // 1 row x 2 cols
const BOUNDS_4_CELLS = [-95, 44, -94.8, 44.2] // 2 rows x 2 cols
const BOUNDS_NO_CELLS = [-95, 44, -94.9, 44.1] // 1 row x 0 cols

/** The year land cover is asked for: the middle of a 2021-2025 data window */
const YEAR = 2023

/** The cell size the tests keep grids under, in meters */
const CELL_SIZE = 10000

/** A grid kept in the database */
const CACHED_GRID = makeTestGrid({
  rows: 1,
  cols: 1,
  cell: () => ({ elevation: 100, landCover: 5, roughness: 0.1 })
})

/** The ids of the store's cells, "row-col", in order */
const idsOf = (grid) => cellsOf(grid).map((cell) => cell.id)

/**
 * Keeps a grid in the database for state 27, as an earlier game would have.
 * @param {number} landCoverYear - The year it was drawn from
 * @param {Object} [grid] - The grid
 * @param {Object} [more] - Anything else to record, such as another build
 *   version or the board file it came from
 */
const keep = (landCoverYear, grid = CACHED_GRID, more = {}) =>
  putGrid({
    state: '27',
    cellSize: CELL_SIZE,
    landCoverYear,
    buildVersion: BOARD_BUILD_VERSION,
    board: null,
    grid,
    ...more
  })

/** The land cover cost of the NLCD's open water, which is priced as ground */
const NLCD_WATER = nlcdCostMap[11]

/**
 * Gives the game water over the west cell of `BOUNDS_2_CELLS` (and the
 * south-west cell of `BOUNDS_4_CELLS`): a box whose edge runs between the
 * centers of the first and second columns, and of the first and second rows.
 */
const waterOverFirstCell = () =>
  useWaterStore().setData(
    waterData({
      sea: [
        lake([
          { lat: 43.5, lng: -95.5 },
          { lat: 43.5, lng: -94.9 },
          { lat: 44.1, lng: -94.9 },
          { lat: 44.1, lng: -95.5 }
        ])
      ]
    })
  )

/** A land cover result with every picture loaded */
const landCover = (...costs) => ({ costs, failed: 0 })

/**
 * An elevation result: each cell's average height, in the grid's order (null
 * for a cell no tile reached), and level ground inside every cell
 */
const heights = (...values) => ({
  elevation: Float32Array.from(values, (value) => value ?? NaN),
  roughness: new Float32Array(values.length)
})

describe('Grid Store', () => {
  let gridStore

  beforeEach(() => {
    vi.clearAllMocks()
    // Default mock implementations
    mockPlanElevations.mockImplementation(() => ({ requestCount: 3, fetch: mockFetchElevations }))
    mockPlanLandCover.mockImplementation(() => ({ requestCount: 1, fetch: mockFetchLandCover }))
    mockFetchElevations.mockResolvedValue(heights())
    mockFetchLandCover.mockResolvedValue(landCover())
    mockLandCoverYearFor.mockImplementation(async (year) => year)
    gridStore = useGridStore()
    gridStore.reset()
  })

  describe('Initial State', () => {
    it('should start with an empty grid', () => {
      expect(gridStore.grid).toBeNull()
    })

    it('should start with isGridGenerated as false', () => {
      expect(gridStore.isGridGenerated).toBe(false)
    })

    it('should start with isLoadingElevation as false', () => {
      expect(gridStore.isLoadingElevation).toBe(false)
    })

    it('should start with isLoadingLandCover as false', () => {
      expect(gridStore.isLoadingLandCover).toBe(false)
    })

    it('should start with no error', () => {
      expect(gridStore.error).toBeNull()
    })

    it('should start at zero percent', () => {
      expect(gridStore.progressPercent).toBe(0)
    })
  })

  describe('generateGrid with kept grids', () => {
    it('should use a kept grid drawn from the year the server serves', async () => {
      await keep(YEAR)

      const result = await gridStore.generateGrid('27', [-95, 44, -94, 45], CELL_SIZE, YEAR)

      expect(result).toBe(true)
      expect(cellsOf(gridStore.grid)).toEqual(cellsOf(CACHED_GRID))
      expect(gridStore.isGridGenerated).toBe(true)
      expect(mockFetchElevations).not.toHaveBeenCalled()
      expect(mockFetchLandCover).not.toHaveBeenCalled()
    })

    it('should read the slope of a grid kept before roughness and climb were split as its roughness', async () => {
      // Grids kept before #160 hold `slope`, which was the roughness on
      // nearly every cell
      const { roughness, ...rest } = CACHED_GRID
      await keep(YEAR, { ...rest, slope: roughness })

      await gridStore.generateGrid('27', [-95, 44, -94, 45], CELL_SIZE, YEAR)

      expect(cellsOf(gridStore.grid)).toEqual(cellsOf(CACHED_GRID))
      expect(mockFetchElevations).not.toHaveBeenCalled()
    })

    it('should use the kept grid when the server serves the year it was drawn from, not the one asked', async () => {
      // The server lacks 2023; the grid was drawn from 2022, its closest
      await keep(YEAR - 1)
      mockLandCoverYearFor.mockResolvedValue(YEAR - 1)

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR)

      expect(cellsOf(gridStore.grid)).toEqual(cellsOf(CACHED_GRID))
      expect(mockFetchLandCover).not.toHaveBeenCalled()
    })

    it('should build the grid again once the server has a closer year', async () => {
      // Drawn from 2022 when the server lacked 2023; now it has 2023
      await keep(YEAR - 1)
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 7))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR)

      expect(mockFetchLandCover).toHaveBeenCalled()
      expect(idsOf(gridStore.grid)).toEqual(['0-0', '0-1'])
    })

    it('should not use a grid kept for another state', async () => {
      await putGrid({ state: '06', cellSize: CELL_SIZE, landCoverYear: YEAR, grid: CACHED_GRID })
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 7))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR)

      expect(idsOf(gridStore.grid)).toEqual(['0-0', '0-1'])
    })

    it('should keep a new grid with the year it was drawn from', async () => {
      // The server's closest year differs from the one asked
      mockLandCoverYearFor.mockResolvedValue(YEAR - 1)
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 7))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR)

      const kept = await getGrid('27', CELL_SIZE, YEAR - 1)
      expect(cellsOf(kept.grid)).toEqual(cellsOf(gridStore.grid))
    })

    it('should keep the grids of other years alongside a new one', async () => {
      // Saved games played on the older grid still need it
      await keep(YEAR - 1)
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 7))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR)

      expect(await getGridYears('27', CELL_SIZE)).toEqual([YEAR - 1, YEAR])
    })

    it('should record what the grid in play was built from', async () => {
      mockLandCoverYearFor.mockResolvedValue(YEAR - 1)
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 7))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR)

      expect(gridStore.source).toEqual({
        state: '27',
        bounds: BOUNDS_2_CELLS,
        cellSize: CELL_SIZE,
        landCoverYear: YEAR - 1,
        buildVersion: BOARD_BUILD_VERSION,
        board: null
      })
    })

    it("should use a kept grid, whatever its year, when the server's years cannot be had", async () => {
      await keep(YEAR - 2)
      mockLandCoverYearFor.mockRejectedValue(new Error('Network error'))

      const result = await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR)

      expect(result).toBe(true)
      expect(cellsOf(gridStore.grid)).toEqual(cellsOf(CACHED_GRID))
      expect(gridStore.source.landCoverYear).toBe(YEAR - 2)
      expect(gridStore.error).toBeNull()
      expect(mockFetchElevations).not.toHaveBeenCalled()
    })

    it("should use the kept grid closest to the year asked when the server's years cannot be had", async () => {
      // 2019 and 2027 are both four years off 2023; the later wins the tie
      await keep(YEAR - 4)
      await keep(YEAR + 4)
      await keep(YEAR - 1)
      mockLandCoverYearFor.mockRejectedValue(new Error('Network error'))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR)
      expect(gridStore.source.landCoverYear).toBe(YEAR - 1)

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR + 1)
      expect(gridStore.source.landCoverYear).toBe(YEAR - 1)

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR - 3)
      expect(gridStore.source.landCoverYear).toBe(YEAR - 4)

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR + 2)
      expect(gridStore.source.landCoverYear).toBe(YEAR + 4)
    })
  })

  describe('gridForSave', () => {
    /** What a save made on a 2-cell grid drawn from 2022 records */
    const SAVED_SOURCE = {
      state: '27',
      bounds: BOUNDS_2_CELLS,
      cellSize: CELL_SIZE,
      landCoverYear: YEAR - 1,
      buildVersion: BOARD_BUILD_VERSION,
      board: null
    }

    it('should hand back the kept grid without downloading anything', async () => {
      await keep(YEAR - 1)

      const found = await gridStore.gridForSave(SAVED_SOURCE)

      expect(cellsOf(found.grid)).toEqual(cellsOf(CACHED_GRID))
      expect(found.source).toEqual(SAVED_SOURCE)
      expect(mockLandCoverYearFor).not.toHaveBeenCalled()
      expect(mockFetchElevations).not.toHaveBeenCalled()
    })

    it('should build the grid again from the same year when none is kept', async () => {
      // A grid of another year is no use: the save was played on 2022's
      await keep(YEAR)
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 7))

      const found = await gridStore.gridForSave(SAVED_SOURCE)

      expect(idsOf(found.grid)).toEqual(['0-0', '0-1'])
      expect(mockLandCoverYearFor).not.toHaveBeenCalled()
      expect(mockPlanLandCover).toHaveBeenCalledWith(expect.any(Object), YEAR - 1)
    })

    it('should keep a grid it builds again', async () => {
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 7))

      const found = await gridStore.gridForSave(SAVED_SOURCE)

      const kept = await getGrid('27', CELL_SIZE, YEAR - 1)
      expect(cellsOf(kept.grid)).toEqual(cellsOf(found.grid))
    })

    it('should not put the grid in play, so a failed load leaves the game as it was', async () => {
      gridStore.setGrid(CACHED_GRID, { ...SAVED_SOURCE, landCoverYear: YEAR })
      mockFetchElevations.mockRejectedValue(new Error('Network error'))

      const found = await gridStore.gridForSave(SAVED_SOURCE)

      expect(found).toBe(false)
      expect(gridStore.error).toMatch(/elevation/i)
      expect(gridStore.failedSource).toBe('elevation')
      expect(cellsOf(gridStore.grid)).toEqual(cellsOf(CACHED_GRID))
      expect(gridStore.source.landCoverYear).toBe(YEAR)
    })
  })

  describe('board build versions', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('should build the grid again rather than use one kept from an older build version', async () => {
      await keep(YEAR, CACHED_GRID, { buildVersion: BOARD_BUILD_VERSION - 1 })
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 7))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR)

      expect(mockFetchLandCover).toHaveBeenCalled()
      expect(idsOf(gridStore.grid)).toEqual(['0-0', '0-1'])
      expect((await getGrid('27', CELL_SIZE, YEAR)).buildVersion).toBe(BOARD_BUILD_VERSION)
    })

    it('should not fall back on a grid kept from an older build version when the server is down', async () => {
      await keep(YEAR, CACHED_GRID, { buildVersion: BOARD_BUILD_VERSION - 1 })
      mockLandCoverYearFor.mockRejectedValue(new Error('Network error'))

      expect(await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR)).toBe(false)
      expect(gridStore.error).toMatch(/land cover server/)
      expect(gridStore.failedSource).toBe('landCover')
    })

    it('should fall back on the closest kept grid of the current version when the server is down', async () => {
      // A closer grid of older rules is passed over for a farther one of the current
      await keep(YEAR, CACHED_GRID, { buildVersion: BOARD_BUILD_VERSION - 1 })
      await keep(YEAR - 2)
      mockLandCoverYearFor.mockRejectedValue(new Error('Network error'))

      expect(await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR)).toBe(true)
      expect(gridStore.source.landCoverYear).toBe(YEAR - 2)
    })

    it('should use a kept grid from a prebuilt board, and record the board', async () => {
      await keep(YEAR, CACHED_GRID, { board: FILE })

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, CELL_SIZE, YEAR)

      expect(mockFetchElevations).not.toHaveBeenCalled()
      expect(gridStore.source.board).toBe(FILE)
    })
  })

  describe('playPrebuilt', () => {
    it("should put the board file's grid in play, by its own cell size and year", async () => {
      const { grid: record } = boardFile()

      const result = await gridStore.playPrebuilt(KEY, BOUNDS_2_CELLS, { file: FILE, grid: record })

      expect(result).toBe(true)
      expect(cellsOf(gridStore.grid)).toEqual(cellsOf(FILE_GRID))
      expect(gridStore.isGridGenerated).toBe(true)
      expect(gridStore.source).toEqual({
        state: KEY,
        bounds: BOUNDS_2_CELLS,
        cellSize: record.cellSize,
        landCoverYear: record.landCoverYear,
        buildVersion: BOARD_BUILD_VERSION,
        board: FILE
      })
      expect(mockLandCoverYearFor).not.toHaveBeenCalled()
    })
  })

  describe('gridForSave on a prebuilt board', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    /** What a save made on Rhode Island's prebuilt board records */
    const SAVED_SOURCE = {
      state: KEY,
      bounds: BOUNDS_2_CELLS,
      cellSize: CELL_SIZE,
      landCoverYear: 2022,
      buildVersion: BOARD_BUILD_VERSION,
      board: FILE
    }

    /** Keeps a grid for Rhode Island, as setting up a game would have */
    const keepRI = (more) =>
      putGrid({
        state: KEY,
        cellSize: CELL_SIZE,
        landCoverYear: 2022,
        buildVersion: BOARD_BUILD_VERSION,
        board: FILE,
        grid: CACHED_GRID,
        ...more
      })

    it("should hand back the kept grid from the save's board file without downloading", async () => {
      const fetch = serveBoards()
      await keepRI()

      const found = await gridStore.gridForSave(SAVED_SOURCE)

      expect(cellsOf(found.grid)).toEqual(cellsOf(CACHED_GRID))
      expect(found.source).toEqual(SAVED_SOURCE)
      expect(fetch).not.toHaveBeenCalled()
    })

    it("should download the save's board file when this browser does not keep it, and keep it", async () => {
      serveBoards()

      const found = await gridStore.gridForSave(SAVED_SOURCE)

      expect(cellsOf(found.grid)).toEqual(cellsOf(FILE_GRID))
      expect(found.source).toEqual(SAVED_SOURCE)
      expect(mockFetchElevations).not.toHaveBeenCalled()
      const kept = await getGrid(KEY, CELL_SIZE, 2022)
      expect(cellsOf(kept.grid)).toEqual(cellsOf(FILE_GRID))
      expect(kept.board).toBe(FILE)
    })

    it("should download the save's board file of an older build version", async () => {
      // A newer one is kept, from a game since: the save was played on the older
      await keepRI({ board: 'boards/rhode-island-newer.json.gz' })
      const older = BOARD_BUILD_VERSION - 1
      serveBoards({
        file: boardFile({ buildVersion: older, grid: { ...boardFile().grid, buildVersion: older } })
      })

      const found = await gridStore.gridForSave({ ...SAVED_SOURCE, buildVersion: older })

      expect(cellsOf(found.grid)).toEqual(cellsOf(FILE_GRID))
      expect(found.source.buildVersion).toBe(older)
      // Not kept in place of the newer grid new games on the board use
      expect((await getGrid(KEY, CELL_SIZE, 2022)).buildVersion).toBe(BOARD_BUILD_VERSION)
    })

    it('should not take a board file of another version than the save names', async () => {
      const older = BOARD_BUILD_VERSION - 1
      serveBoards({ file: boardFile({ grid: { ...boardFile().grid, buildVersion: older } }) })
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 7))

      const found = await gridStore.gridForSave(SAVED_SOURCE)

      expect(idsOf(found.grid)).toEqual(['0-0', '0-1'])
      expect(found.source.board).toBeNull()
    })

    it("should use a kept grid of the same version and year when the save's board file is gone", async () => {
      serveBoards({ file: null })
      await keepRI({ board: 'boards/rhode-island-newer.json.gz' })

      const found = await gridStore.gridForSave(SAVED_SOURCE)

      expect(cellsOf(found.grid)).toEqual(cellsOf(CACHED_GRID))
      expect(found.source.board).toBe('boards/rhode-island-newer.json.gz')
      expect(mockFetchElevations).not.toHaveBeenCalled()
    })

    it("should build the grid again when the board file isn't the grid the save names", async () => {
      // Another cell size: the save's track would not sit on it
      serveBoards({ file: boardFile({ grid: { ...boardFile().grid, cellSize: 5000 } }) })
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 7))

      const found = await gridStore.gridForSave(SAVED_SOURCE)

      expect(idsOf(found.grid)).toEqual(['0-0', '0-1'])
      expect(found.source).toEqual({
        ...SAVED_SOURCE,
        buildVersion: BOARD_BUILD_VERSION,
        board: null
      })
    })
  })

  describe('gridForSave on a save made before build versions', () => {
    /** What such a save records: no build version, no board */
    const OLD_SOURCE = {
      state: '27',
      bounds: BOUNDS_2_CELLS,
      cellSize: CELL_SIZE,
      landCoverYear: YEAR
    }

    it('should hand back a grid kept from before build versions', async () => {
      await putGrid({ state: '27', cellSize: CELL_SIZE, landCoverYear: YEAR, grid: CACHED_GRID })

      const found = await gridStore.gridForSave(OLD_SOURCE)

      expect(cellsOf(found.grid)).toEqual(cellsOf(CACHED_GRID))
      expect(mockFetchElevations).not.toHaveBeenCalled()
    })

    it('should use a grid kept by the current rules, as building it again would make that', async () => {
      await keep(YEAR, CACHED_GRID, { board: FILE })

      const found = await gridStore.gridForSave(OLD_SOURCE)

      expect(cellsOf(found.grid)).toEqual(cellsOf(CACHED_GRID))
      expect(found.source).toEqual({
        ...OLD_SOURCE,
        buildVersion: BOARD_BUILD_VERSION,
        board: FILE
      })
      expect(mockFetchElevations).not.toHaveBeenCalled()
    })

    it('should build the grid again by the current rules when none is kept, and record that', async () => {
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 7))

      const found = await gridStore.gridForSave(OLD_SOURCE)

      expect(idsOf(found.grid)).toEqual(['0-0', '0-1'])
      expect(found.source).toEqual({
        ...OLD_SOURCE,
        buildVersion: BOARD_BUILD_VERSION,
        board: null
      })
    })
  })

  describe('generateGrid land cover year', () => {
    it('should draw land cover from the year the server has closest to the one asked', async () => {
      mockLandCoverYearFor.mockResolvedValue(2021)
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 7))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(mockLandCoverYearFor).toHaveBeenCalledWith(YEAR)
      expect(mockPlanLandCover.mock.calls[0][1]).toBe(2021)
    })

    it("should end on its error screen if the server's years cannot be had", async () => {
      mockLandCoverYearFor.mockRejectedValue(new Error('Land cover server answered 503'))

      const result = await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(result).toBe(false)
      expect(gridStore.error).toMatch(/land cover server/)
      expect(gridStore.currentPhase).toBe('')
      expect(mockFetchElevations).not.toHaveBeenCalled()
      expect(mockFetchLandCover).not.toHaveBeenCalled()
    })

    it('should tell the player to check their connection when the server cannot be reached', async () => {
      mockLandCoverYearFor.mockRejectedValue(new Error('Network error'))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(gridStore.error).toMatch(/Check your connection/)
    })

    it('should not blame the connection when the server turns the request down', async () => {
      mockLandCoverYearFor.mockRejectedValue(
        new RequestError('Land cover server answered 400', 400)
      )

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(gridStore.error).toMatch(/turned down/)
      expect(gridStore.error).toMatch(/error 400/)
      expect(gridStore.error).not.toMatch(/connection/)
    })
  })

  describe('generateGrid loading states', () => {
    it('should set isLoadingElevation to true during fetch', async () => {
      const loadingStates = []

      mockFetchElevations.mockImplementation(async () => {
        loadingStates.push({ elevation: gridStore.isLoadingElevation })
        return heights(100, 200)
      })
      mockFetchLandCover.mockResolvedValue(landCover(5, 5))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(loadingStates[0].elevation).toBe(true)
      expect(gridStore.isLoadingElevation).toBe(false)
    })

    it('should set isLoadingLandCover to true during fetch', async () => {
      let wasLoadingLandCover = false

      mockFetchElevations.mockResolvedValue(heights(100, 200, 300, 400))
      mockFetchLandCover.mockImplementation(async () => {
        if (gridStore.isLoadingLandCover) {
          wasLoadingLandCover = true
        }
        return landCover(5, 5, 5, 5)
      })

      await gridStore.generateGrid('27', BOUNDS_4_CELLS, 10000, YEAR)

      expect(wasLoadingLandCover).toBe(true)
      expect(gridStore.isLoadingLandCover).toBe(false)
    })

    it('should reset loading states after completion', async () => {
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 5))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(gridStore.isLoadingElevation).toBe(false)
      expect(gridStore.isLoadingLandCover).toBe(false)
    })
  })

  describe('generateGrid error handling', () => {
    it('should handle elevation fetch errors gracefully', async () => {
      mockFetchElevations.mockRejectedValue(new Error('Elevation error'))

      // Should not throw
      const result = await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(result).toBe(false)
      expect(gridStore.isLoadingElevation).toBe(false)
      expect(gridStore.isGridGenerated).toBe(false)
    })

    it('should surface an error message when elevation fails', async () => {
      mockFetchElevations.mockRejectedValue(new Error('Elevation error'))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(gridStore.error).toMatch(/elevation/i)
    })

    it('should clear the phase on failure so the progress UI can move on', async () => {
      mockFetchElevations.mockRejectedValue(new Error('Elevation error'))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(gridStore.currentPhase).toBe('')
    })

    it('should not proceed to land cover when elevation fails', async () => {
      mockFetchElevations.mockRejectedValue(new Error('Elevation error'))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(mockFetchLandCover).not.toHaveBeenCalled()
    })

    it('should handle land cover fetch errors gracefully', async () => {
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockRejectedValue(new Error('Land cover error'))

      // Should not throw
      const result = await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(result).toBe(false)
      expect(gridStore.isLoadingLandCover).toBe(false)
      expect(gridStore.isGridGenerated).toBe(false)
      expect(gridStore.error).toMatch(/land cover/i)
      expect(gridStore.failedSource).toBe('landCover')
    })

    it('should report a failure when no elevation data comes back at all', async () => {
      // Every tile failed, so there is nothing worth asking land cover about
      mockFetchElevations.mockResolvedValue(heights(null, null))

      const result = await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(result).toBe(false)
      expect(gridStore.error).toMatch(/elevation/i)
      expect(mockFetchLandCover).not.toHaveBeenCalled()
    })

    it('should report a failure when most elevation lookups fail', async () => {
      // A failed tile leaves its cells null rather than throwing, so a broken
      // run would otherwise reach the end and cache a grid full of holes.
      mockFetchElevations.mockResolvedValue(heights(100, null, null, null))

      const result = await gridStore.generateGrid('27', BOUNDS_4_CELLS, 10000, YEAR)

      expect(result).toBe(false)
      expect(gridStore.isGridGenerated).toBe(false)
      expect(gridStore.error).toMatch(/elevation data was missing for 3 of 4/i)
      expect(gridStore.failedSource).toBe('elevation')
      expect(mockFetchLandCover).not.toHaveBeenCalled()
    })

    it('should not keep a grid from a mostly-failed elevation pass', async () => {
      mockFetchElevations.mockResolvedValue(heights(100, null, null, null))

      await gridStore.generateGrid('27', BOUNDS_4_CELLS, CELL_SIZE, YEAR)

      // A kept fragment would be reused on every future game in this state
      expect(await getGridYears('27', CELL_SIZE)).toEqual([])
    })

    it('should not count a sea-level reading as an elevation failure', async () => {
      // Zero is a real reading, not a failed lookup; counting it as one would
      // fail setup for a flat coastal region.
      mockFetchElevations.mockResolvedValue(heights(0, 0, 0, 400))
      mockFetchLandCover.mockResolvedValue(landCover(5, 5, 5, 5))

      const result = await gridStore.generateGrid('27', BOUNDS_4_CELLS, 10000, YEAR)

      expect(result).toBe(true)
      expect(gridStore.error).toBeNull()
    })

    it('should report a failure when most land cover pictures fail', async () => {
      // A failed picture leaves its cells null rather than throwing, so this
      // would otherwise read as success and get cached as a fragmented grid.
      mockFetchElevations.mockResolvedValue(heights(100, 200, 300, 400))
      mockFetchLandCover.mockResolvedValue({ costs: [5, null, null, null], failed: 3 })

      const result = await gridStore.generateGrid('27', BOUNDS_4_CELLS, 10000, YEAR)

      expect(result).toBe(false)
      expect(gridStore.isGridGenerated).toBe(false)
      expect(gridStore.error).toMatch(/land cover data was missing for 3 of 4/i)
      expect(gridStore.failedSource).toBe('landCover')
    })

    it('should not keep a grid from a mostly-failed land cover pass', async () => {
      mockFetchElevations.mockResolvedValue(heights(100, 200, 300, 400))
      mockFetchLandCover.mockResolvedValue({ costs: [5, null, null, null], failed: 3 })

      await gridStore.generateGrid('27', BOUNDS_4_CELLS, CELL_SIZE, YEAR)

      // A kept fragment would be reused on every future game in this state
      expect(await getGridYears('27', CELL_SIZE)).toEqual([])
    })

    it('should report a failure when every land cover picture fails', async () => {
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue({ costs: [null, null], failed: 2 })

      const result = await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(result).toBe(false)
      expect(gridStore.isGridGenerated).toBe(false)
      expect(gridStore.error).toMatch(/land cover data was missing for 2 of 2/i)
    })

    it('should count the cells a game plays on without, lost to failed downloads', async () => {
      // One cell's elevation tile and another's land cover picture failed:
      // few enough for a game to go on, but a prebuilt board must not
      mockFetchElevations.mockResolvedValue(heights(100, 200, 300, null))
      mockFetchLandCover.mockResolvedValue({ costs: [5, null, 5, 5], failed: 1 })

      const result = await gridStore.generateGrid('27', BOUNDS_4_CELLS, 10000, YEAR)

      expect(result).toBe(true)
      expect(gridStore.lostCells).toEqual({ elevation: 1, landCover: 1 })
    })

    it('should count no cells lost when nothing failed', async () => {
      mockFetchElevations.mockResolvedValue(heights(100, 200, 300, 400))
      mockFetchLandCover.mockResolvedValue({ costs: [5, null, null, null], failed: 0 })

      await gridStore.generateGrid('27', BOUNDS_4_CELLS, 10000, YEAR)

      expect(gridStore.lostCells).toEqual({ elevation: 0, landCover: 0 })
    })

    it('should not count cells beyond the border as a land cover failure', async () => {
      // Texas' box reaches into Mexico, where the NLCD has no data. Those
      // cells drop out, but nothing failed, so setup goes ahead.
      mockFetchElevations.mockResolvedValue(heights(100, 200, 300, 400))
      mockFetchLandCover.mockResolvedValue({ costs: [5, null, null, null], failed: 0 })

      const result = await gridStore.generateGrid('27', BOUNDS_4_CELLS, 10000, YEAR)

      expect(result).toBe(true)
      expect(gridStore.grid.count).toBe(1)
    })

    it('should report a failure when no cell has both kinds of terrain data', async () => {
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(null, null))

      const result = await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(result).toBe(false)
      expect(gridStore.error).toMatch(/no terrain data/i)
      expect(gridStore.failedSource).toBe('terrain')
    })

    it('should end on its error screen if planning the downloads fails', async () => {
      // A throw here used to escape setup and leave the progress bar up forever
      mockPlanLandCover.mockImplementation(() => {
        throw new RangeError('Maximum call stack size exceeded')
      })

      const result = await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(result).toBe(false)
      expect(gridStore.error).toMatch(/terrain downloads/i)
      expect(gridStore.failedSource).toBe('other')
      expect(gridStore.currentPhase).toBe('')
      expect(mockFetchElevations).not.toHaveBeenCalled()
    })

    it('should report a failure when the region is too small to hold a cell', async () => {
      const result = await gridStore.generateGrid('27', BOUNDS_NO_CELLS, 10000, YEAR)

      expect(result).toBe(false)
      expect(gridStore.error).toMatch(/too small/i)
      expect(gridStore.failedSource).toBe('board')
      expect(mockFetchElevations).not.toHaveBeenCalled()
    })

    it('should clear a previous error when generation is retried', async () => {
      mockFetchElevations.mockRejectedValueOnce(new Error('Elevation error'))
      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)
      expect(gridStore.error).not.toBeNull()

      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 5))

      const result = await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(result).toBe(true)
      expect(gridStore.error).toBeNull()
      expect(gridStore.failedSource).toBeNull()
    })
  })

  describe('generateGrid data processing', () => {
    it("should ask both sources about the grid's shape, at the cell size", async () => {
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 5))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      const [elevationShape, elevationCellSize] = mockPlanElevations.mock.calls[0]
      const [landCoverShape] = mockPlanLandCover.mock.calls[0]
      expect(elevationShape).toMatchObject({ rows: 1, cols: 2, south: 44, west: -95 })
      expect(landCoverShape).toEqual(elevationShape)
      expect(elevationCellSize).toBe(10000)
    })

    it('should keep land at sea level and work out its roughness', async () => {
      // Regression: a reading of 0 used to drop the cell, and the cost step
      // (later the slope step) skipped it too, so land at sea level vanished
      // from the board.
      mockFetchElevations.mockResolvedValue(heights(0, 100))
      mockFetchLandCover.mockResolvedValue(landCover(5, 5))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(idsOf(gridStore.grid)).toEqual(['0-0', '0-1'])
      expect(cellsOf(gridStore.grid).every((cell) => Number.isFinite(cell.roughness))).toBe(true)
    })

    it('should keep land below sea level', async () => {
      mockFetchElevations.mockResolvedValue(heights(-20, 100))
      mockFetchLandCover.mockResolvedValue(landCover(5, 5))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(cellsOf(gridStore.grid).map((cell) => cell.elevation)).toEqual([-20, 100])
    })

    it('should keep the sea on the board as water, though the land cover has nothing there', async () => {
      // Out at sea: the tiles read the sea floor, and the NLCD has no data
      waterOverFirstCell()
      mockFetchElevations.mockResolvedValue(heights(-30, 100))
      mockFetchLandCover.mockResolvedValue(landCover(null, 5))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(cellsOf(gridStore.grid).map((cell) => [cell.id, cell.water])).toEqual([
        ['0-0', 1],
        ['0-1', 0]
      ])
    })

    it('should mark a lake as water from the water data', async () => {
      waterOverFirstCell()
      mockFetchElevations.mockResolvedValue(heights(300, 310))
      mockFetchLandCover.mockResolvedValue(landCover(5, 5))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(cellsOf(gridStore.grid).map((cell) => cell.water)).toEqual([1, 0])
    })

    it("should treat the land cover's open water as ground, not water", async () => {
      // No water data here: the NLCD's ponds are just wet ground
      mockFetchElevations.mockResolvedValue(heights(300, 310))
      mockFetchLandCover.mockResolvedValue(landCover(NLCD_WATER, 5))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(cellsOf(gridStore.grid).map((cell) => [cell.landCover, cell.water])).toEqual([
        [NLCD_WATER, 0],
        [5, 0]
      ])
    })

    it("should leave off land beyond the land cover's reach", async () => {
      // Over the border: a height, but no land cover, and no water
      mockFetchElevations.mockResolvedValue(heights(300, 310))
      mockFetchLandCover.mockResolvedValue(landCover(null, 5))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(idsOf(gridStore.grid)).toEqual(['0-1'])
    })

    it('should fail setup when the water data cannot be loaded', async () => {
      const waterStore = useWaterStore()
      waterStore.data = null
      vi.spyOn(waterStore, 'load').mockResolvedValue(false)
      mockFetchElevations.mockResolvedValue(heights(300, 310))
      mockFetchLandCover.mockResolvedValue(landCover(5, 5))

      const result = await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(result).toBe(false)
      expect(gridStore.error).toMatch(/rivers and lakes/)
      expect(gridStore.failedSource).toBe('water')
    })

    it('should drop cells whose elevation could not be had', async () => {
      // One failed tile in four stays under the acceptable failure rate, so
      // this exercises the filter, not the failure guard
      mockFetchElevations.mockResolvedValue(heights(null, 200, 300, 400))
      mockFetchLandCover.mockResolvedValue(landCover(7, 8, 9, 10))

      await gridStore.generateGrid('27', BOUNDS_4_CELLS, 10000, YEAR)

      expect(idsOf(gridStore.grid)).toEqual(['0-1', '1-0', '1-1'])
      expect(cellsOf(gridStore.grid).map((cell) => cell.landCover)).toEqual([8, 9, 10])
    })

    it('should pair each cell with its own terrain data', async () => {
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 7))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(
        cellsOf(gridStore.grid).map((cell) => [cell.id, cell.elevation, cell.landCover])
      ).toEqual([
        ['0-0', 100, 5],
        ['0-1', 200, 7]
      ])
    })

    it('should set isGridGenerated to true after successful generation', async () => {
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 5))

      const result = await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(result).toBe(true)
      expect(gridStore.isGridGenerated).toBe(true)
      expect(gridStore.grid.count).toBeGreaterThan(0)
    })

    it('should replace any existing grid rather than appending to it', async () => {
      // Regression: cells used to be pushed straight onto the store's array, so
      // a grid left over from a loaded save shifted every terrain lookup onto
      // the wrong cell and the stale cells survived the filter.
      const stale = makeTestGrid({
        rows: 3,
        cols: 3,
        cell: () => ({ elevation: 999, landCover: 999, roughness: 0.999 })
      })
      gridStore.setGrid(stale, null)

      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 7))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(gridStore.grid.count).toBe(2)
      expect(idsOf(gridStore.grid)).toEqual(['0-0', '0-1'])
      expect(cellsOf(gridStore.grid).some((cell) => cell.elevation === 999)).toBe(false)
    })

    it('should give each cell its land cover, and level ground no roughness', async () => {
      mockFetchElevations.mockResolvedValue(heights(100, 100, 100, 100))
      mockFetchLandCover.mockResolvedValue(landCover(10, 20, 30, 40))

      await gridStore.generateGrid('27', BOUNDS_4_CELLS, 10000, YEAR)

      const cells = cellsOf(gridStore.grid)
      expect(cells.map((cell) => cell.landCover)).toEqual([10, 20, 30, 40])
      expect(cells.map((cell) => cell.roughness)).toEqual([0, 0, 0, 0])
    })

    it('should give a cell the roughness inside it', async () => {
      // The south-west cell's ground is as broken as a 10% grade inside
      mockFetchElevations.mockResolvedValue({
        elevation: Float32Array.from([100, 100, 100, 100]),
        roughness: Float32Array.from([0.1, 0, 0, 0])
      })
      mockFetchLandCover.mockResolvedValue(landCover(10, 10, 10, 10))

      await gridStore.generateGrid('27', BOUNDS_4_CELLS, 10000, YEAR)

      const [rough, ...level] = cellsOf(gridStore.grid).map((cell) => cell.roughness)
      expect(rough).toBeCloseTo(0.1, 6)
      expect(level).toEqual([0, 0, 0])
    })

    it("should not make a cell rough for its neighbors' heights", async () => {
      // Each cell level inside, but far apart in height: the climb between
      // them is priced along each line (see climb.js), not kept in the grid
      mockFetchElevations.mockResolvedValue(heights(100, 400, 700, 1000))
      mockFetchLandCover.mockResolvedValue(landCover(10, 10, 10, 10))

      await gridStore.generateGrid('27', BOUNDS_4_CELLS, 10000, YEAR)

      expect(cellsOf(gridStore.grid).map((cell) => cell.roughness)).toEqual([0, 0, 0, 0])
    })

    it('should count a cell no pixel steepness was measured in as level', async () => {
      // A sliver at a tile's edge has a height but no roughness reading
      mockFetchElevations.mockResolvedValue({
        elevation: Float32Array.from([100, 100]),
        roughness: Float32Array.from([NaN, 0.05])
      })
      mockFetchLandCover.mockResolvedValue(landCover(10, 10))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      const [sliver, rough] = cellsOf(gridStore.grid).map((cell) => cell.roughness)
      expect(sliver).toBe(0)
      expect(rough).toBeCloseTo(0.05, 6)
    })
  })

  describe('progressPercent', () => {
    it('should know the whole job before the first download starts', async () => {
      // Both sources are planned up front, so the bar never jumps backward
      // when the second phase starts and turns out to have work in it.
      let landCoverTotalDuringElevation = null
      mockPlanLandCover.mockImplementation(() => ({ requestCount: 4, fetch: mockFetchLandCover }))
      mockFetchElevations.mockImplementation(async () => {
        landCoverTotalDuringElevation = gridStore.landCoverProgress.total
        return heights(100, 200)
      })
      mockFetchLandCover.mockResolvedValue(landCover(5, 5))

      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)

      expect(landCoverTotalDuringElevation).toBe(4)
    })

    it('should weight the slow land cover pictures above their share of requests', () => {
      // 90 small tiles done and 4 big pictures to go is not 96% of the wait.
      // Asserting the relationship rather than the formula keeps this from
      // having to be rewritten every time the timings are re-measured.
      gridStore.elevationProgress = { completed: 90, total: 90 }
      gridStore.landCoverProgress = { completed: 0, total: 4 }

      expect(gridStore.progressPercent).toBeLessThan((90 / 94) * 100)
      expect(gridStore.progressPercent).toBeGreaterThan(0)
    })

    it('should reach 100 when both phases are complete', () => {
      gridStore.elevationProgress = { completed: 100, total: 100 }
      gridStore.landCoverProgress = { completed: 4, total: 4 }

      expect(gridStore.progressPercent).toBe(100)
    })

    it('should not report 100 while any request is still outstanding', () => {
      // 397 of 399 rounded up to 100%, so a run stalled on two hung requests
      // looked like a finished one and the player had nothing to go on but a
      // full bar that never moved (#85).
      gridStore.elevationProgress = { completed: 397, total: 399 }
      gridStore.landCoverProgress = { completed: 0, total: 0 }

      expect(gridStore.progressPercent).toBeLessThan(100)
    })

    it('should stay at zero before any work is queued', () => {
      expect(gridStore.progressPercent).toBe(0)
    })

    it('should never exceed 100 if a phase reports more than its total', () => {
      gridStore.elevationProgress = { completed: 20, total: 20 }
      gridStore.landCoverProgress = { completed: 5, total: 4 }

      expect(gridStore.progressPercent).toBeLessThanOrEqual(100)
    })
  })

  describe('clearError', () => {
    it('should drop the error without discarding the grid', async () => {
      mockFetchElevations.mockResolvedValue(heights(100, 200))
      mockFetchLandCover.mockResolvedValue(landCover(5, 5))
      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)
      const generated = gridStore.grid

      gridStore.error = 'something went wrong'
      gridStore.clearError()

      expect(gridStore.error).toBeNull()
      expect(gridStore.grid).toBe(generated)
    })
  })

  describe('reset', () => {
    it('should clear progress and error state along with the grid', async () => {
      mockFetchElevations.mockRejectedValue(new Error('Elevation error'))
      await gridStore.generateGrid('27', BOUNDS_2_CELLS, 10000, YEAR)
      expect(gridStore.error).not.toBeNull()

      gridStore.reset()

      expect(gridStore.grid).toBeNull()
      expect(gridStore.isGridGenerated).toBe(false)
      expect(gridStore.error).toBeNull()
      expect(gridStore.currentPhase).toBe('')
      expect(gridStore.elevationProgress).toEqual({ completed: 0, total: 0 })
      expect(gridStore.landCoverProgress).toEqual({ completed: 0, total: 0 })
      expect(gridStore.progressPercent).toBe(0)
    })

    it('should forget what the grid was built from', () => {
      gridStore.setGrid(CACHED_GRID, {
        state: '27',
        bounds: BOUNDS_2_CELLS,
        cellSize: CELL_SIZE,
        landCoverYear: YEAR
      })

      gridStore.reset()

      expect(gridStore.source).toBeNull()
    })
  })
})
