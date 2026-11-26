/**
 * Bot Runner Tests
 *
 * Computer players' turns coming round by themselves. In a game with people,
 * under a veil that goes up before the turn's work starts and lifts when a
 * person's turn comes round, with no pause between computer players. In a
 * game of computer players only, with no veil and a countdown after each
 * turn that Continue cuts short. After every computer player's turn, that
 * player is picked out on the map. And never a turn played or ended in a
 * game that has since been loaded over or won.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import { usePlayerStore } from '@/stores/players'
import { useGameStore } from '@/stores/game'
import { useHistoryStore } from '@/stores/history'
import { useMapStore } from '@/stores/map'
import { useBotRunner, CONTINUE_AFTER_S, PAINT_WAIT_MS } from '@/composables/bot/useBotRunner'

// The turn itself is tested in useBot.spec.js; here it only has to be called
const playTurn = vi.fn()
vi.mock('@/composables/bot/useBot', () => ({
  useBot: () => ({ playTurn })
}))

/**
 * How long a frame takes here. happy-dom runs animation frames on a timer
 * the fake timers cannot reach, so the tests give frames one they can.
 */
const FRAME_MS = 16

describe('useBotRunner', () => {
  let scope
  let playerStore
  let runner

  /** Sets the players up and starts the runner, as the game screen does */
  function start(roster) {
    playerStore = usePlayerStore()
    roster.forEach(({ name, isBot }, i) =>
      playerStore.addPlayer({ name, isBot, color: ['red', 'blue', 'green'][i], cash: 0 })
    )
    playerStore.startGame()
    scope = effectScope()
    runner = scope.run(() => useBotRunner())
  }

  /**
   * Lets the screen be drawn once — the next animation frame, and the timeout
   * after it — so a computer player's turn waiting on it plays
   */
  async function paint() {
    await vi.advanceTimersByTimeAsync(FRAME_MS)
    // The fake timers only run a timeout set for "now" once the clock moves
    await vi.advanceTimersByTimeAsync(1)
    await nextTick()
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback) => setTimeout(callback, FRAME_MS))
    vi.stubGlobal('cancelAnimationFrame', (id) => clearTimeout(id))
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    playTurn.mockReset()
    playTurn.mockReturnValue({ events: [], errors: [], endedTurn: false })
  })

  afterEach(() => {
    scope?.stop()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  describe('in a game with people', () => {
    it('should veil the map, and only play the turn once the veil is drawn', async () => {
      start([
        { name: 'Bot 1', isBot: true },
        { name: 'Ann', isBot: false }
      ])

      expect(runner.isPlanning.value).toBe(true)
      expect(playTurn).not.toHaveBeenCalled()

      await paint()

      expect(playTurn).toHaveBeenCalledWith(1)
    })

    it("should end a computer player's turn straight away, and lift the veil for a person", async () => {
      start([
        { name: 'Bot 1', isBot: true },
        { name: 'Ann', isBot: false }
      ])

      await paint()

      expect(playerStore.activePlayer.name).toBe('Ann')
      expect(runner.isPlanning.value).toBe(false)
      // Ended like anyone's turn, so it is in the history
      expect(useHistoryStore().turns).toMatchObject([{ playerId: 1, hadProblem: false }])
    })

    it("should leave a person's turn alone", async () => {
      start([
        { name: 'Ann', isBot: false },
        { name: 'Bot 1', isBot: true }
      ])

      await vi.advanceTimersByTimeAsync(10_000)

      expect(playTurn).not.toHaveBeenCalled()
      expect(runner.isPlanning.value).toBe(false)
      expect(playerStore.activePlayer.name).toBe('Ann')
    })

    it('should keep the veil up from one computer player to the next', async () => {
      start([
        { name: 'Bot 1', isBot: true },
        { name: 'Bot 2', isBot: true },
        { name: 'Ann', isBot: false }
      ])

      await paint()

      // Bot 2 is up next, still under the veil
      expect(playTurn.mock.calls).toEqual([[1]])
      expect(playerStore.activePlayer.name).toBe('Bot 2')
      expect(runner.isPlanning.value).toBe(true)

      await paint()

      expect(playTurn.mock.calls).toEqual([[1], [2]])
      expect(playerStore.activePlayer.name).toBe('Ann')
      expect(runner.isPlanning.value).toBe(false)
    })

    it('should pick out the last computer player to play, even one that built nothing', async () => {
      start([
        { name: 'Bot 1', isBot: true },
        { name: 'Bot 2', isBot: true },
        { name: 'Ann', isBot: false }
      ])

      await paint()
      await paint()

      expect(useMapStore().spotlitIds).toEqual([2])
    })

    it('should play a computer player that plays twice running both times', async () => {
      // The second building round runs backward, so the last player goes twice
      start([
        { name: 'Ann', isBot: false },
        { name: 'Bot 1', isBot: true }
      ])
      playerStore.setActivePlayer(2)
      await nextTick()

      await paint()
      await paint()

      expect(playTurn.mock.calls).toEqual([[2], [2]])
    })

    it('should not end the turn again when throwing in the hand has ended it', async () => {
      start([
        { name: 'Bot 1', isBot: true },
        { name: 'Ann', isBot: false },
        { name: 'Cy', isBot: false }
      ])
      playTurn.mockImplementation(() => {
        // As throwing in the hand does: the turn passes on there and then
        playerStore.setActivePlayer(2)
        return { events: [{ type: 'discard' }], errors: [], endedTurn: true }
      })

      await vi.advanceTimersByTimeAsync(10_000)

      expect(playerStore.activePlayer.name).toBe('Ann')
    })

    it('should end the turn of a computer player whose turn went wrong, and say so', async () => {
      start([
        { name: 'Bot 1', isBot: true },
        { name: 'Ann', isBot: false }
      ])
      playTurn.mockImplementation(() => {
        throw new Error('lost')
      })

      await paint()

      expect(useHistoryStore().turns).toMatchObject([{ playerId: 1, hadProblem: true }])
      expect(playerStore.activePlayer.name).toBe('Ann')
    })
  })

  describe('in a game of computer players only', () => {
    it('should wait out the countdown after a hand thrown in too', async () => {
      start([
        { name: 'Bot 1', isBot: true },
        { name: 'Bot 2', isBot: true }
      ])
      playTurn.mockImplementationOnce(() => {
        // As throwing in the hand does: the turn passes on there and then
        playerStore.setActivePlayer(2)
        return { events: [{ type: 'discard' }], errors: [], endedTurn: true }
      })

      await paint()

      // Bot 1 picked out, and waited on, though Bot 2 holds the turn
      expect(runner.waitingOn.value.name).toBe('Bot 1')
      expect(runner.continueIn.value).toBe(CONTINUE_AFTER_S)
      expect(useMapStore().spotlitIds).toEqual([1])
      await paint()
      expect(playTurn).toHaveBeenCalledTimes(1)

      runner.continueNow()
      await paint()

      // Bot 2's turn, not ended again on the way
      expect(playTurn.mock.calls).toEqual([[1], [2]])
      expect(playerStore.activePlayer.name).toBe('Bot 2')
    })

    it('should not veil the map', async () => {
      start([
        { name: 'Bot 1', isBot: true },
        { name: 'Bot 2', isBot: true }
      ])

      expect(runner.isPlanning.value).toBe(false)
    })

    it('should wait out the countdown after a turn, then go on', async () => {
      start([
        { name: 'Bot 1', isBot: true },
        { name: 'Bot 2', isBot: true }
      ])

      await paint()

      // Up for the table to look at, Bot 1 picked out
      expect(runner.continueIn.value).toBe(CONTINUE_AFTER_S)
      expect(playerStore.activePlayer.name).toBe('Bot 1')
      expect(useMapStore().spotlitIds).toEqual([1])

      await vi.advanceTimersByTimeAsync(1000)
      expect(runner.continueIn.value).toBe(CONTINUE_AFTER_S - 1)

      await vi.advanceTimersByTimeAsync((CONTINUE_AFTER_S - 1) * 1000)
      expect(playerStore.activePlayer.name).toBe('Bot 2')

      // Bot 2 plays, and the countdown starts over for its turn
      await paint()
      expect(playTurn.mock.calls).toEqual([[1], [2]])
      expect(runner.continueIn.value).toBe(CONTINUE_AFTER_S)
    })

    it('should go on at once when Continue is pressed', async () => {
      start([
        { name: 'Bot 1', isBot: true },
        { name: 'Bot 2', isBot: true }
      ])
      await paint()

      runner.continueNow()
      await nextTick()

      expect(playerStore.activePlayer.name).toBe('Bot 2')
      await paint()
      expect(playTurn.mock.calls).toEqual([[1], [2]])
    })

    it('should not end a turn in a game loaded during the countdown', async () => {
      start([
        { name: 'Bot 1', isBot: true },
        { name: 'Bot 2', isBot: true }
      ])
      await paint()

      // Another game, where it is Bot 1's turn too, loaded mid-countdown
      playerStore.setPlayers([
        { id: 1, name: 'Bot 1', color: 'red', cash: 0, isTurn: true, isBot: true },
        { id: 2, name: 'Bot 2', color: 'blue', cash: 0, isTurn: false, isBot: true }
      ])
      await nextTick()
      await vi.advanceTimersByTimeAsync(CONTINUE_AFTER_S * 1000 - FRAME_MS * 2)

      // The loaded game's turn has started afresh, not been ended
      expect(playerStore.activePlayer.name).toBe('Bot 1')
      expect(playTurn).toHaveBeenCalledTimes(2)
    })
  })

  it('should not wait for a frame in a tab out of sight, where none come', async () => {
    start([
      { name: 'Bot 1', isBot: true },
      { name: 'Ann', isBot: false }
    ])
    // Restarted with frames that never come, as in a hidden tab
    scope.stop()
    vi.stubGlobal('requestAnimationFrame', () => 0)
    scope = effectScope()
    runner = scope.run(() => useBotRunner())

    await vi.advanceTimersByTimeAsync(PAINT_WAIT_MS + 1)

    expect(playTurn).toHaveBeenCalledWith(1)
  })

  it('should stop once someone has won, with no veil and no countdown', async () => {
    start([
      { name: 'Bot 1', isBot: true },
      { name: 'Ann', isBot: false }
    ])
    playTurn.mockImplementation(() => {
      useGameStore().declareWinner(1)
      return { events: [], errors: [], endedTurn: false }
    })

    await vi.advanceTimersByTimeAsync(10_000)

    expect(playTurn).toHaveBeenCalledTimes(1)
    expect(playerStore.activePlayer.name).toBe('Bot 1')
    expect(runner.isPlanning.value).toBe(false)
    expect(runner.continueIn.value).toBeNull()
  })
})
