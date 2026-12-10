/**
 * Anonymous game stats tests (gameStats.js)
 *
 * What each event says about a game, that nothing is sent outside the
 * production build, and that nothing about the stats can get in a game's
 * way.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  botKindCounts,
  gameFacts,
  sendStat,
  useGameStats,
  STATS_PATH
} from '@/composables/gameStats'
import { useGameStore } from '@/stores/game'
import { usePlayerStore } from '@/stores/players'
import { useGridStore } from '@/stores/grid'
import { version } from '../../package.json'

/** A one-state board, as the area select screen gives it */
const MINNESOTA = { type: 'Feature', properties: { STATE: '27', NAME: 'Minnesota' } }

const PEOPLE_AND_BOTS = [
  { id: 1, name: 'Ann', isBot: false, botKind: null },
  { id: 2, name: 'Bot 1', isBot: true, botKind: 'standard' },
  { id: 3, name: 'Fast Bot 2', isBot: true, botKind: 'fast' },
  { id: 4, name: 'Bot 3', isBot: true, botKind: 'standard' }
]

describe('botKindCounts', () => {
  it('should count the computer players of each kind, leaving out kinds with none', () => {
    expect(botKindCounts(PEOPLE_AND_BOTS)).toEqual({ standard: 2, fast: 1 })
    expect(botKindCounts(PEOPLE_AND_BOTS.slice(0, 1))).toEqual({})
  })
})

describe('gameFacts', () => {
  it('should say what game it is, and nothing about who played it', () => {
    const facts = gameFacts({
      region: MINNESOTA,
      players: PEOPLE_AND_BOTS,
      settings: { requireMajorCityStart: true },
      prebuilt: false
    })

    expect(facts).toEqual({
      version,
      board: '27',
      boardName: 'Minnesota',
      prebuilt: false,
      people: 1,
      botKinds: { standard: 2, fast: 1 },
      settings: { requireMajorCityStart: true }
    })
    expect(JSON.stringify(facts)).not.toMatch(/Ann|Bot 1/)
  })
})

describe('sending', () => {
  let fetchMock

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  /** The events sent so far, parsed */
  const sent = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))

  describe('sendStat', () => {
    it('should send nothing outside the production build, not even putting the event together', () => {
      const makeEvent = vi.fn(() => ({ kind: 'started' }))

      sendStat(makeEvent)

      expect(makeEvent).not.toHaveBeenCalled()
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('should post the event to the Worker in the production build', () => {
      vi.stubEnv('PROD', true)

      sendStat(() => ({ kind: 'started' }))

      expect(fetchMock).toHaveBeenCalledWith(
        STATS_PATH,
        expect.objectContaining({ method: 'POST', keepalive: true })
      )
      expect(sent()).toEqual([{ kind: 'started' }])
    })

    it('should skip an event that cannot be put together, without throwing', () => {
      vi.stubEnv('PROD', true)
      vi.spyOn(console, 'warn').mockImplementation(() => {})

      expect(() =>
        sendStat(() => {
          throw new Error('no region')
        })
      ).not.toThrow()
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('should ignore a failure to send', async () => {
      vi.stubEnv('PROD', true)
      fetchMock.mockRejectedValue(new TypeError('offline'))

      expect(() => sendStat(() => ({ kind: 'started' }))).not.toThrow()
      // Lets the rejected send settle, which would fail the test if unhandled
      await new Promise((resolve) => setTimeout(resolve))
    })
  })

  describe('useGameStats', () => {
    beforeEach(() => {
      vi.stubEnv('PROD', true)
      const gameStore = useGameStore()
      gameStore.setRegion(MINNESOTA)
      gameStore.setGameSettings({ requireMajorCityStart: false, limitTownBuilders: true })
      usePlayerStore().players = PEOPLE_AND_BOTS.map((player) => ({ ...player }))
    })

    it('should report a started game, prebuilt if its grid came from a board file', () => {
      useGridStore().source = { board: 'boards/27-abc.json.gz' }

      useGameStats().reportStarted()

      expect(sent()).toEqual([
        expect.objectContaining({ kind: 'started', board: '27', prebuilt: true, people: 1 })
      ])
    })

    it("should report a computer player's win with its kind, the rounds, and the minutes", () => {
      const gameStore = useGameStore()
      // The 31st round, counting from 0
      gameStore.turn = 30
      gameStore.addPlayTime(45 * 60 + 40)

      useGameStats().reportFinished(3)

      expect(sent()).toEqual([
        expect.objectContaining({
          kind: 'finished',
          prebuilt: false,
          winner: 'bot',
          winnerBotKind: 'fast',
          rounds: 31,
          minutes: 46
        })
      ])
    })

    it("should report a person's win with no kind", () => {
      useGameStats().reportFinished(1)

      expect(sent()[0]).toMatchObject({ winner: 'person', winnerBotKind: null, rounds: 1 })
    })

    it('should report a failed setup with its source, or as other when none was recorded', () => {
      const { reportSetupFailed } = useGameStats()

      reportSetupFailed('landCover', false)
      reportSetupFailed(null, true)

      expect(sent()).toEqual([
        expect.objectContaining({ kind: 'setupFailed', source: 'landCover', prebuilt: false }),
        expect.objectContaining({ kind: 'setupFailed', source: 'other', prebuilt: true })
      ])
    })
  })
})
