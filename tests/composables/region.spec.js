/**
 * Region Tests
 *
 * The region being played is read the same way by the map's mask and the
 * build rules: its Polygon and MultiPolygon features, whether it is given as
 * one feature or a collection, with anything else left out.
 */

import { describe, it, expect } from 'vitest'
import { reactive } from 'vue'
import { regionPolygons, regionTest, regionOutline, regionCells } from '@/composables/map/region'
import { cellCenter, cellIndexes } from '@/composables/map/cellGrid'
import { makeGrid, makeRegion } from '../utils/botBoard'
import { makeTestGrid } from '../utils/testGrid'

const polygon = (x) => ({
  type: 'Feature',
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [x, 0],
        [x + 2, 0],
        [x + 2, 2],
        [x, 2],
        [x, 0]
      ]
    ]
  }
})

describe('regionPolygons', () => {
  it('should read a single feature', () => {
    expect(regionPolygons(polygon(0))).toHaveLength(1)
  })

  it('should read every feature of a collection', () => {
    const region = { type: 'FeatureCollection', features: [polygon(0), polygon(5)] }

    expect(regionPolygons(region)).toHaveLength(2)
  })

  it('should leave out features that are not polygons', () => {
    const region = {
      type: 'FeatureCollection',
      features: [
        polygon(0),
        { type: 'Feature', geometry: null },
        { type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] } }
      ]
    }

    expect(regionPolygons(region)).toHaveLength(1)
  })

  it('should give nothing for no region', () => {
    expect(regionPolygons(null)).toEqual([])
  })
})

describe('regionTest', () => {
  it('should tell points inside the region from points outside', () => {
    const isInRegion = regionTest(polygon(0))

    expect(isInRegion({ lat: 1, lng: 1 })).toBe(true)
    expect(isInRegion({ lat: 1, lng: 3 })).toBe(false)
  })

  it('should count every piece of a region in several pieces', () => {
    const isInRegion = regionTest({ type: 'FeatureCollection', features: [polygon(0), polygon(5)] })

    expect(isInRegion({ lat: 1, lng: 6 })).toBe(true)
    expect(isInRegion({ lat: 1, lng: 4 })).toBe(false)
  })

  it('should read a region held in the store, as a reactive object', () => {
    expect(regionTest(reactive(polygon(0)))({ lat: 1, lng: 1 })).toBe(true)
  })

  it('should give the same region the same test every time, held in the store or not', () => {
    // So what is worked out per test, such as the route search's marking of
    // the cells inside the region, is worked out once for a game
    const region = polygon(0)
    const isInRegion = regionTest(region)
    expect(regionTest(region)).toBe(isInRegion)
    expect(regionTest(reactive(region))).toBe(isInRegion)
    expect(regionTest(polygon(0))).not.toBe(isInRegion)
  })

  it("should count every point as inside a damaged save's region that is not GeoJSON", () => {
    expect(regionTest('27')({ lat: 1, lng: 1 })).toBe(true)
  })

  it('should count everywhere as inside when there is no region', () => {
    expect(regionTest(null)({ lat: 50, lng: 50 })).toBe(true)
  })

  it('should not be thrown by a feature that is not a polygon', () => {
    const region = {
      type: 'FeatureCollection',
      features: [polygon(0), { type: 'Feature', geometry: null }]
    }

    expect(regionTest(region)({ lat: 1, lng: 1 })).toBe(true)
  })
})

describe('regionOutline', () => {
  it('should give every ring of every piece, holes and all, as points', () => {
    const square = (x, size) => [
      [x, 0],
      [x + size, 0],
      [x + size, size],
      [x, size],
      [x, 0]
    ]
    const region = {
      type: 'Feature',
      geometry: {
        type: 'MultiPolygon',
        coordinates: [[square(0, 4), square(1, 1)], [square(10, 2)]]
      }
    }

    const outline = regionOutline(regionTest(region))

    expect(outline).toHaveLength(3)
    expect(outline[2][1]).toEqual({ lat: 0, lng: 12 })
  })

  it('should give no border for no region, and none known for a test it did not make', () => {
    expect(regionOutline(regionTest(null))).toEqual([])
    expect(regionOutline(() => true)).toBeNull()
  })
})

describe('regionCells', () => {
  /** The cells a test says are inside, one center at a time */
  const oneByOne = (grid, test) =>
    cellIndexes(grid).filter((index) => test(cellCenter(grid, index)))
  const insideOf = (mask) => [...mask.keys()].filter((index) => mask[index])

  it('should mark the same cells as testing each center, on a state with a notch', () => {
    const grid = makeGrid()
    const test = regionTest(makeRegion())

    expect(insideOf(regionCells(grid, test))).toEqual(oneByOne(grid, test))
  })

  it('should leave a hole out and take an island in, as the test does', () => {
    // A 10 × 10 board of one-degree cells; a square with a square hole in
    // it, and a separate island to the east
    const grid = makeTestGrid({ rows: 10, cols: 10, latStep: 1, lngStep: 1 })
    const ring = (west, south, east, north) => [
      [west, south],
      [east, south],
      [east, north],
      [west, north],
      [west, south]
    ]
    const test = regionTest({
      type: 'Feature',
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [ring(0.2, 0.2, 6.8, 6.8), ring(2.2, 2.2, 4.8, 4.8)],
          [ring(7.2, 3.3, 9.6, 8.1)]
        ]
      }
    })

    const inside = insideOf(regionCells(grid, test))

    expect(inside).toEqual(oneByOne(grid, test))
    // A cell in the hole is out; one on the island is in
    expect(inside).not.toContain(3 * 10 + 3)
    expect(inside).toContain(5 * 10 + 8)
  })

  it('should take in where two pieces overlap, as the test does', () => {
    // Two states whose borders overlap, from 4.6 to 6.1
    const grid = makeTestGrid({ rows: 6, cols: 10, latStep: 1, lngStep: 1 })
    const state = (west, east) => ({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [west, 0.2],
            [east, 0.2],
            [east, 5.8],
            [west, 5.8],
            [west, 0.2]
          ]
        ]
      }
    })
    const test = regionTest({
      type: 'FeatureCollection',
      features: [state(0.2, 6.1), state(4.6, 9.8)]
    })

    const inside = insideOf(regionCells(grid, test))

    expect(inside).toEqual(oneByOne(grid, test))
    // The overlap: column 5, whose center (5.5) is in both states
    expect(inside).toContain(2 * 10 + 5)
  })

  it('should mark every cell on the board for no region', () => {
    const grid = makeGrid()

    expect(insideOf(regionCells(grid, regionTest(null)))).toEqual(cellIndexes(grid))
  })

  it('should ask a test of unknown border about each center', () => {
    const grid = makeGrid()
    // Only the western half
    const test = ({ lng }) => lng < grid.west + (grid.cols / 2) * grid.lngStep

    expect(insideOf(regionCells(grid, test))).toEqual(oneByOne(grid, test))
  })
})
