/**
 * Board Check Tests (scripts/boards/checks.mjs)
 *
 * A rebuilt board is refused if a request failed, if it has holes in its
 * data, or if it changed more than a data refresh should change it.
 */

import { describe, it, expect } from 'vitest'
import {
  badNumbers,
  changeProblems,
  gridProblems,
  lostCellProblems,
  requestProblems,
  townProblems
} from '../../../scripts/boards/checks.mjs'

/** A board's counts, as buildBoard.mjs makes them */
const stats = (overrides = {}) => ({
  towns: 40,
  industries: 100,
  cells: 1000,
  cellSize: 2500,
  bounds: [-97, 43, -89, 49],
  sites: { 27: 40 },
  ...overrides
})

/** A 2x2 grid with every cell on the board and its terrain filled in */
const grid = (overrides = {}) => ({
  count: 4,
  present: new Uint8Array([1, 1, 1, 1]),
  elevation: new Float32Array([100, 200, 300, 400]),
  landCover: new Uint16Array([300, 300, 0, 500]),
  roughness: new Float32Array([0.01, 0.02, 0, 0.03]),
  water: new Uint8Array([0, 0, 1, 0]),
  ...overrides
})

describe('requestProblems', () => {
  it('lists the requests that failed, and passes considered answers', () => {
    const outcomes = new Map([
      ['https://a.test/ok', 200],
      ['https://a.test/not-yet', 404],
      ['https://a.test/down', 503],
      ['https://a.test/hung', 'Request timed out after 30000ms']
    ])
    expect(requestProblems(outcomes)).toEqual([
      'Request failed (503): https://a.test/down',
      'Request failed (Request timed out after 30000ms): https://a.test/hung'
    ])
  })
})

describe('lostCellProblems', () => {
  it('passes a grid that lost nothing, and names each source that lost cells', () => {
    expect(lostCellProblems({ elevation: 0, landCover: 0 })).toEqual([])
    expect(lostCellProblems({ elevation: 0, landCover: 120 })).toEqual([
      '120 cells lost their landCover to failed downloads'
    ])
  })
})

describe('badNumbers', () => {
  it('finds NaN and infinity anywhere in plain data', () => {
    const data = { a: 1, b: [2, NaN], c: { d: Infinity, e: 'text', f: null } }
    expect(badNumbers(data)).toEqual(['/b/1', '/c/d'])
  })

  it('leaves typed arrays to the grid check, where holes are NaN by design', () => {
    expect(badNumbers({ elevation: new Float32Array([NaN]) })).toEqual([])
  })
})

describe('gridProblems', () => {
  it('passes a whole grid, water cells with no land cover included', () => {
    expect(gridProblems(grid())).toEqual([])
  })

  it('refuses an empty grid', () => {
    expect(gridProblems(grid({ count: 0 }))).toEqual(['The grid has no cells'])
    expect(gridProblems(null)).toEqual(['The grid has no cells'])
  })

  it('counts the cells on the board missing their terrain, and ignores holes', () => {
    const problems = gridProblems(
      grid({
        present: new Uint8Array([1, 1, 1, 0]),
        elevation: new Float32Array([NaN, 200, 300, NaN]),
        landCover: new Uint16Array([300, 0, 0, 0]),
        roughness: new Float32Array([0.01, NaN, 0, NaN]),
        water: new Uint8Array([0, 0, 1, 0])
      })
    )
    expect(problems).toEqual([
      '1 cells on the board have no elevation',
      '1 cells on the board have no landCover',
      '1 cells on the board have no roughness'
    ])
  })
})

describe('townProblems', () => {
  it('refuses a board with no towns, or a state with no sites', () => {
    expect(townProblems(stats())).toEqual([])
    expect(townProblems(stats({ towns: 0, sites: { 27: 40, 55: 0 } }))).toEqual([
      'The board has no towns',
      'State 55 has no town sites'
    ])
  })
})

describe('changeProblems', () => {
  it('passes a first build, with nothing to compare', () => {
    expect(changeProblems(stats(), null)).toEqual([])
  })

  it('allows towns to change by up to 10%, and industries by up to 15%', () => {
    expect(changeProblems(stats({ towns: 44, industries: 85 }), stats())).toEqual([])
    expect(changeProblems(stats({ towns: 36, industries: 115 }), stats())).toEqual([])
  })

  it('refuses a bigger change in towns or industries', () => {
    expect(changeProblems(stats({ towns: 45, industries: 84 }), stats())).toEqual([
      'Towns changed by 13% (40 → 45), more than 10%',
      'Industries changed by 16% (100 → 84), more than 15%'
    ])
  })

  it('refuses any change in cells when the outline and cell size are the same', () => {
    expect(changeProblems(stats({ cells: 999 }), stats())).toEqual([
      "Cells changed (1000 → 999) though the outline and cell size didn't"
    ])
  })

  it('allows the cells to change when the board is cut differently', () => {
    expect(changeProblems(stats({ cells: 900, cellSize: 2600 }), stats())).toEqual([])
    expect(changeProblems(stats({ cells: 900, bounds: [-97, 43, -89, 49.5] }), stats())).toEqual([])
  })
})
