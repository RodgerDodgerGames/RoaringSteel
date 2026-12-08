/**
 * Board Builder Run Tests (scripts/boards/main.mjs)
 *
 * The builder builds every board the Area Select screen offers, each once
 * however many groupings offer it, can be told to build just some, and
 * names each file by its contents.
 */

import { afterEach, beforeEach, describe, it, expect } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  boardFileName,
  earlierManifest,
  everyBoard,
  pickBoards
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
