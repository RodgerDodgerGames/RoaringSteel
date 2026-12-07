/**
 * Board File Tests (boardFile.js)
 *
 * A board file must read back exactly as it was written: the grid's typed
 * arrays byte for byte (NaN heights for holes included), and the cached
 * town and jobs data as plain data.
 */

import { describe, it, expect } from 'vitest'
import { decodeBoardFile, encodeBoardFile } from '@/composables/setup/boardFile'

/** Reads a file back from what it was written as */
const roundTrip = (board) => decodeBoardFile(encodeBoardFile(board))

describe('board files', () => {
  it('reads a grid back exactly, typed arrays and all', () => {
    const grid = {
      rows: 2,
      cols: 2,
      count: 3,
      present: new Uint8Array([1, 1, 0, 1]),
      elevation: new Float32Array([12.5, -3, NaN, 1000.25]),
      landCover: new Uint16Array([300, 9990, 0, 0]),
      roughness: new Float32Array([0.01, 0.2, NaN, 0]),
      water: new Uint8Array([0, 0, 0, 1])
    }
    const read = roundTrip({ grid: { state: '44', grid } }).grid.grid

    expect(read.rows).toBe(2)
    ;['present', 'elevation', 'landCover', 'roughness', 'water'].forEach((name) => {
      expect(read[name]).toBeInstanceOf(grid[name].constructor)
      expect(Array.from(read[name])).toEqual(Array.from(grid[name]))
    })
    expect(Number.isNaN(read.elevation[2])).toBe(true)
  })

  it('keeps plain data as it is', () => {
    const caches = {
      townSites_44: {
        dataWindow: { start: 2019, end: 2023, middle: 2021 },
        sites: [{ msa: '39300' }]
      }
    }
    expect(roundTrip({ caches }).caches).toEqual(caches)
  })

  it('reads back arrays bigger than one slice of the encoding', () => {
    const big = new Float32Array(100000).map((_, i) => i * 0.5)
    expect(Array.from(roundTrip({ big }).big)).toEqual(Array.from(big))
  })

  it('writes only the part of the buffer an array covers', () => {
    const whole = new Uint16Array([1, 2, 3, 4, 5])
    const part = whole.subarray(1, 3)
    expect(Array.from(roundTrip({ part }).part)).toEqual([2, 3])
  })

  it('refuses a file naming an array type that does not exist', () => {
    const json = JSON.stringify({ grid: { $typedArray: 'BigNonsenseArray', base64: '' } })
    expect(() => decodeBoardFile(json)).toThrow(/unknown kind of array/)
  })
})
