/**
 * Region (region.js)
 *
 * Reads the region being played — the state the game is set in, as GeoJSON —
 * for the map's mask (regionMask.js) and the build rules (buildRules.js).
 * Both read it through here, so what is grayed out and what track is kept
 * out of can never disagree.
 *
 * @module composables/map/region
 */

import { toRaw } from 'vue'
import { bbox, booleanPointInPolygon } from '@turf/turf'

/**
 * The region's polygons, as GeoJSON features. The region is a Feature, or a
 * FeatureCollection whose features together make it up; anything in it that
 * is not a Polygon or MultiPolygon (a damaged save) is left out.
 *
 * Read from the raw object, not the store's reactive copy: a state outline
 * has thousands of points, and every read through Vue's proxy costs extra on
 * checks that run as the cursor moves.
 *
 * @param {Object|null} region - GeoJSON Feature or FeatureCollection
 * @returns {Array<Object>} Polygon and MultiPolygon features; none for no region
 */
export function regionPolygons(region) {
  const raw = toRaw(region)
  if (!raw) return []
  const features = raw.type === 'FeatureCollection' ? raw.features.map(toRaw) : [raw]
  return features.filter(({ geometry } = {}) =>
    ['Polygon', 'MultiPolygon'].includes(geometry?.type)
  )
}

/**
 * The test made for each region so far (see `regionTest`), by the region's
 * raw object, so a game asks for its region's test as often as it likes and
 * always gets the same one back.
 * @type {WeakMap<Object, Function>}
 */
const regionTests = new WeakMap()

/**
 * A test for whether points are inside the region, made once per region so
 * each point costs as little as possible: a point outside a polygon's
 * bounding box is ruled out before the polygon itself is looked at.
 *
 * The same region always gets the same test back. What is worked out from
 * a test can then be kept and found again by it: the route search marks
 * every cell of the grid as in or out of the region once per test (see
 * `regionMask` in botPathfinder.js), which takes seconds on a board with a
 * long, ragged coastline, and setup's check of which towns track can reach
 * (see reachableTowns.js) leaves that marking for the computer players'
 * searches to use, rather than each working it out again.
 *
 * With no region at all (a damaged save) there is no outside to keep track
 * out of, so every point counts as inside.
 *
 * @param {Object|null} region - GeoJSON Feature or FeatureCollection
 * @returns {Function} (point: {lat, lng}) => boolean, true if inside
 */
export function regionTest(region) {
  // Only an object can be kept by: a damaged save's region may be anything
  const raw = toRaw(region)
  const canKeep = raw !== null && typeof raw === 'object'
  if (canKeep && regionTests.has(raw)) return regionTests.get(raw)

  const features = regionPolygons(region)
  const polygons = features.map((feature) => ({ feature, box: bbox(feature) }))
  const test =
    polygons.length === 0
      ? () => true
      : ({ lat, lng }) =>
          polygons.some(
            ({ feature, box: [west, south, east, north] }) =>
              lng >= west &&
              lng <= east &&
              lat >= south &&
              lat <= north &&
              booleanPointInPolygon([lng, lat], feature)
          )
  if (canKeep) regionTests.set(raw, test)
  regionOutlines.set(test, outlineOf(features))
  regionPieces.set(test, piecesOf(features))
  return test
}

/**
 * The outline of the region each test was made for (see `regionOutline`), by
 * the test.
 * @type {WeakMap<Function, Array<Array<{lat: number, lng: number}>>>}
 */
const regionOutlines = new WeakMap()

/**
 * The pieces of the region each test was made for (see `regionCells`), by
 * the test.
 * @type {WeakMap<Function, Array<Array<Array<{lat: number, lng: number}>>>>}
 */
const regionPieces = new WeakMap()

/**
 * Each polygon of a region on its own — a piece of the region, with its
 * outer edge first and the edge of every hole in it after — as rings of
 * points.
 * @param {Array<Object>} features - Polygon and MultiPolygon features (see
 *   `regionPolygons`)
 * @returns {Array<Array<Array<{lat: number, lng: number}>>>} The pieces
 */
function piecesOf(features) {
  return features
    .flatMap(({ geometry }) =>
      geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
    )
    .map((rings) => rings.map((ring) => ring.map(([lng, lat]) => ({ lat, lng }))))
}

/**
 * Every ring of a region's polygons — each piece's outer edge and the edge
 * of every hole in it — as points.
 * @param {Array<Object>} features - Polygon and MultiPolygon features (see
 *   `regionPolygons`)
 * @returns {Array<Array<{lat: number, lng: number}>>} The rings
 */
function outlineOf(features) {
  return features
    .flatMap(({ geometry }) =>
      geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates.flat()
    )
    .map((ring) => ring.map(([lng, lat]) => ({ lat, lng })))
}

/**
 * The border of the region a test was made for (see `regionTest`): every
 * ring of its polygons, as points. Where the border runs is all that tells
 * the cells it passes through from those wholly inside or outside the
 * region, so a check along a line need only be made in the cells the border
 * passes through (see `searchBoard` in botPathfinder.js).
 *
 * @param {Function} isInRegion - A region test
 * @returns {Array<Array<{lat: number, lng: number}>>|null} The rings — none
 *   for no region, where nothing is outside — or null for a test
 *   `regionTest` did not make, whose border is not known
 */
export function regionOutline(isInRegion) {
  return regionOutlines.get(isInRegion) ?? null
}

/**
 * Which cells of a grid have their center inside the region a test was made
 * for (see `regionTest`).
 *
 * Testing every cell's center against a state outline of thousands of
 * points, one by one, took seconds on a full-size board, and every game's
 * first computer player turn waited on it (see `regionMask` in
 * botPathfinder.js). This works a row at a time instead, one piece of the
 * region (a polygon) after another: the line through a row's cell centers
 * crosses the piece's border at a few points, and the cells between the
 * first crossing and the second are inside, between the second and the
 * third outside, and so on. Counting crossings of the piece's outer edge
 * and its holes alike puts a hole's cells outside. A cell inside any piece
 * is inside the region, as the test has it — even where two pieces overlap
 * (neighboring states whose borders were drawn a little differently), which
 * counting the crossings of every piece's border together would get wrong.
 *
 * With no region at all, every cell on the board is inside. A test
 * `regionTest` did not make has no known border, and is asked about each
 * cell's center in turn.
 *
 * @param {Object} grid - The grid (see cellGrid.js)
 * @param {Function} isInRegion - A region test
 * @returns {Uint8Array} Per cell, 1 if it is on the board and its center is
 *   inside the region, 0 otherwise
 */
export function regionCells(grid, isInRegion) {
  const { rows, cols, south, west, latStep, lngStep, present } = grid
  const inside = new Uint8Array(present.length)
  const pieces = regionPieces.get(isInRegion)

  if (!pieces) {
    for (let index = 0; index < present.length; index++) {
      const lat = south + (Math.floor(index / cols) + 0.5) * latStep
      const lng = west + ((index % cols) + 0.5) * lngStep
      inside[index] = present[index] && isInRegion({ lat, lng }) ? 1 : 0
    }
    return inside
  }
  // No region at all: nowhere is outside
  if (pieces.length === 0) {
    for (let index = 0; index < present.length; index++) inside[index] = present[index] ? 1 : 0
    return inside
  }

  pieces.forEach((rings) => {
    // Every edge of the piece's rings that is not level (a level edge is
    // never crossed by a row's line, only run along)
    const edges = rings.flatMap((ring) =>
      ring
        .map((from, i) => [from, ring[(i + 1) % ring.length]])
        .filter(([from, to]) => from.lat !== to.lat)
    )

    for (let row = 0; row < rows; row++) {
      const lat = south + (row + 0.5) * latStep
      // Where the row's line crosses the piece's border, west to east. An
      // edge counts as crossed when one end is on or below the line and the
      // other above, so a line through a corner counts it once, not twice.
      const crossings = edges
        .filter(([from, to]) => from.lat <= lat !== to.lat <= lat)
        .map(
          ([from, to]) => from.lng + ((lat - from.lat) * (to.lng - from.lng)) / (to.lat - from.lat)
        )
        .sort((a, b) => a - b)
      // Inside between each odd crossing and the even one after it: the
      // cells whose centers, west + (col + 0.5) × lngStep, lie between the two
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        const first = Math.max(0, Math.floor((crossings[k] - west) / lngStep - 0.5) + 1)
        const last = Math.min(cols - 1, Math.ceil((crossings[k + 1] - west) / lngStep - 0.5) - 1)
        for (let col = first; col <= last; col++) {
          const index = row * cols + col
          if (present[index]) inside[index] = 1
        }
      }
    }
  })
  return inside
}
