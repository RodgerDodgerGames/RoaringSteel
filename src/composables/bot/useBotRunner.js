/**
 * Bot Runner (useBotRunner.js)
 *
 * Plays the computer players' turns as they come round. A computer player
 * works out its whole turn at once, which holds the browser up for a moment
 * — longer on a big board — so the map is not left to stall half-drawn
 * meanwhile. How turns are shown depends on whether people are playing.
 *
 * In a game with people in it, the map is veiled while computer players
 * play (`isPlanning`: dimmed and blurred, with a spinner and whose turn it
 * is, see BotTurnVeil.vue):
 * 1. the veil goes up as a computer player's turn comes round, and the turn
 *    waits until it is on screen (`afterPaint`), so the work of the turn
 *    never holds up drawing it;
 * 2. the whole turn is played at once (see useBot.js), the player is picked
 *    out in the Plan view (see the map store's `spotlitIds`), and the turn
 *    is ended straight away;
 * 3. another computer player's turn starts over at step 1 under the same
 *    veil; once a person's turn comes round, the veil lifts on the Plan view
 *    with the last computer player picked out, so what it did shows.
 *
 * In a game of computer players only, there is no veil: the turns are what
 * there is to watch. After each, the player is picked out, and the game
 * waits `CONTINUE_AFTER_S` seconds before ending the turn (`continueIn`
 * counts them down), or less if Continue is pressed (`continueNow`).
 *
 * What a turn did goes into the turn history like anyone's turn (see the
 * history store), and, in debug mode, is printed to the console with the
 * reasoning behind it (see botTurnLog.js).
 *
 * Used by the game screen, for as long as it is up; it hands what this
 * returns to the parts of the screen that show it. Every wait checks, when
 * it is over, that the game is still the one it was waiting on: a game
 * loaded or started meanwhile has different players, and the wait is
 * dropped rather than playing or ending a turn in it.
 *
 * A computer player's turn that goes wrong in a way nobody foresaw (the code
 * throws) is not allowed to stop the game: it is logged, marked as a
 * problem in the turn history, and the turn is ended as it stands.
 *
 * @module composables/bot/useBotRunner
 */

import { ref, watch, onScopeDispose } from 'vue'
import { useGameStore } from '@/stores/game'
import { usePlayerStore } from '@/stores/players'
import { useHistoryStore } from '@/stores/history'
import { useMapStore } from '@/stores/map'
import { useTurn } from '@/composables/useTurn'
import { useBot } from './useBot'
import { logBotTurn } from './botTurnLog'

/**
 * How long a game of computer players only waits on each finished turn
 * before going on, in seconds, unless Continue is pressed sooner
 */
export const CONTINUE_AFTER_S = 20

/**
 * The longest a computer player's turn waits for the screen to be drawn, in
 * ms. A browser draws nothing in a tab out of sight, so a turn waiting on
 * the drawing would wait until the tab was looked at again; this keeps the
 * game going behind other tabs, as it always has.
 */
export const PAINT_WAIT_MS = 100

/** The key the game screen provides the runner under, for the dock */
export const botRunnerKey = Symbol('botRunner')

export function useBotRunner() {
  const gameStore = useGameStore()
  const playerStore = usePlayerStore()
  const historyStore = useHistoryStore()
  const mapStore = useMapStore()
  const { endTurn } = useTurn()
  const { playTurn } = useBot()

  /**
   * Whether the map is veiled: a computer player is playing in a game with
   * people in it
   */
  const isPlanning = ref(false)

  /**
   * Seconds left before a game of computer players only goes on from a
   * finished turn, or null while it is not waiting
   */
  const continueIn = ref(null)

  /**
   * The computer player whose finished turn a game of computer players only
   * is waiting on, or null. Not always the player holding the turn: throwing
   * in the hand passes the turn on there and then.
   */
  const waitingOn = ref(null)

  /** The one wait in progress, if any: a timer, an animation frame, a countdown */
  let timer = null
  let frame = null
  let ticker = null
  /** What going on from a finished turn does, while a game waits on one */
  let goOn = null

  function cancel() {
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    clearInterval(ticker)
    timer = null
    frame = null
    ticker = null
    goOn = null
    continueIn.value = null
    waitingOn.value = null
  }

  /** Whether every player is a computer player */
  const isAllBots = () =>
    playerStore.players.length > 0 && playerStore.players.every((player) => player.isBot)

  /**
   * Whether a player still holds the turn in a game that is still on. The
   * player object is compared, not the id: a loaded game has new player
   * objects, even where the ids are the same.
   */
  const stillTheirTurn = (player) => playerStore.activePlayer === player && !gameStore.isOver

  /**
   * Runs something once the screen has been drawn as it stands: after the
   * next animation frame (which comes just before the browser draws), and
   * then a timeout (which comes after). Vue puts a change on the page before
   * the frame, so the veil just raised is on screen before the turn's work
   * starts. In a tab out of sight there are no frames, so it waits no longer
   * than `PAINT_WAIT_MS` for one.
   * @param {Function} then - What to run
   */
  function afterPaint(then) {
    const drawn = () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      frame = null
      timer = setTimeout(then, 0)
    }
    frame = requestAnimationFrame(drawn)
    timer = setTimeout(drawn, PAINT_WAIT_MS)
  }

  /**
   * Starts the active player's turn going, if they are a computer player, and
   * raises or lowers the veil to suit. Safe to call at any time; it replaces
   * any wait already in progress.
   */
  function schedule() {
    cancel()
    const player = playerStore.activePlayer
    const isBotTurn = Boolean(player?.isBot) && !gameStore.isOver
    isPlanning.value = isBotTurn && !isAllBots()
    if (isBotTurn) afterPaint(() => takeTurn(player))
  }

  /**
   * Plays a computer player's turn, picks them out on the map, and ends the
   * turn: straight away in a game with people in it, after the countdown in
   * a game of computer players only.
   * @param {Object} player - The computer player
   */
  function takeTurn(player) {
    timer = null
    if (!stillTheirTurn(player)) return schedule()

    const round = gameStore.turn
    const isBuildingRound = gameStore.isBuildingRound
    let report
    try {
      report = playTurn(player.id)
    } catch (error) {
      console.error(`Computer player ${player.name} could not finish their turn:`, error)
      report = { events: [], errors: [{ action: 'turn', error: String(error) }], endedTurn: false }
    }
    // In debug mode, the turn and the reasoning behind it, in the console
    logBotTurn({ name: player.name, round, isBuildingRound, report })
    // The turn's own record is kept as it plays (see the history store);
    // all the runner adds is whether anything went wrong
    if (report.errors.length) historyStore.flagProblem(player.id, round)
    // What it did, picked out in the Plan view for whoever looks next
    mapStore.setSpotlight([player.id])

    /**
     * Ends the turn, if it is still theirs — throwing in the hand has ended
     * it already — and starts the next
     */
    const finish = () => {
      cancel()
      if (!report.endedTurn && stillTheirTurn(player)) endTurn()
      schedule()
    }
    if (!isAllBots()) return finish()

    // A game of computer players only waits for the table, or the countdown,
    // after every turn, a hand thrown in included
    goOn = finish
    waitingOn.value = player
    continueIn.value = CONTINUE_AFTER_S
    ticker = setInterval(() => {
      continueIn.value--
      if (continueIn.value <= 0) finish()
    }, 1000)
  }

  /**
   * Goes on from a finished turn now, in a game of computer players only,
   * rather than waiting out the countdown. Does nothing while not waiting.
   */
  function continueNow() {
    goOn?.()
  }

  // A new player's turn, or a game loaded with different players. The same
  // player playing twice running (the turn of a building round) does not
  // change who is active, so ending a turn schedules the next one itself too.
  // A hand thrown in passes the turn on while a game of computer players
  // only is still waiting on it; that wait is left to run. A game loaded
  // meanwhile has other players, and starts afresh.
  watch(
    () => playerStore.activePlayer,
    () => {
      if (!playerStore.players.includes(waitingOn.value)) schedule()
    },
    { immediate: true }
  )
  // A game won lifts the veil
  watch(() => gameStore.isOver, schedule)
  onScopeDispose(cancel)

  return { isPlanning, continueIn, waitingOn, continueNow }
}
