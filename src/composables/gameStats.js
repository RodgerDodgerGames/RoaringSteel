/**
 * Anonymous game stats (gameStats.js)
 *
 * A few facts about each game, sent to the site's own Worker (see
 * worker/stats.js) to help balance the game: which boards are played, by
 * how many people and computer players, how often the computer players win,
 * how many rounds and minutes a game takes, and which data source lets a
 * new game's setup down.
 *
 * Three events are sent:
 * - `started`: a new game's setup has finished and play begins (see
 *   App.vue). Loading a saved game sends nothing.
 * - `finished`: someone has won (see victory.js), with whether it was a
 *   person or a computer player (and which kind), the rounds played, and
 *   the minutes played (see usePlayClock.js).
 * - `setupFailed`: a new game's setup failed, with the data source to
 *   blame (SETUP_SOURCES in config/stats.js). Each failed attempt counts,
 *   retries included.
 *
 * Each also says which version of the game sent it, which board was played,
 * whether it was prebuilt or built live, how many people and computer
 * players of each kind were in it, and the game settings it was played by.
 *
 * "Prebuilt" means the board's grid came from a prebuilt board file (the
 * grid store's `source.board`), and for a failed setup, that one was
 * installed for the attempt. The two differ only for a board whose file
 * could not be downloaded this time but whose grid was kept from an
 * earlier game on it: the game is played on that grid, so counts as
 * prebuilt.
 *
 * Nothing else: no names, no saved games, no time of day, nothing that
 * tells one player or game from another. The Worker stores only the date
 * each event arrived. The stats are always on, and the About dialog and
 * README's privacy note say so.
 *
 * Only the production build sends anything. The dev server has no Worker to
 * take them, and tests send nothing. Sending never gets in a game's way: an
 * event that can't be put together is skipped, sending isn't waited for,
 * and a failure is ignored.
 *
 * @module composables/gameStats
 */

import { version } from '../../package.json'
import { useGameStore } from '@/stores/game'
import { usePlayerStore } from '@/stores/players'
import { useGridStore } from '@/stores/grid'
import { boardKey } from '@/composables/setup/boards'
import { SETUP_SOURCES } from '@/config/stats'

/** Where the events go: the site's own Worker (see worker/index.js) */
export const STATS_PATH = '/api/stats'

/**
 * Counts the computer players of each kind.
 * @param {Array<{isBot: boolean, botKind: string|null}>} players - The game's players
 * @returns {Object<string, number>} How many of each kind (a key of
 *   BOT_KINDS) there are; kinds with none are left out
 */
export function botKindCounts(players) {
  const counts = {}
  for (const { isBot, botKind } of players) {
    if (isBot) counts[botKind] = (counts[botKind] ?? 0) + 1
  }
  return counts
}

/**
 * What every event says about the game: the version of the game, the
 * board, whether it is prebuilt, who plays it, and its settings.
 * @param {Object} game
 * @param {Object} game.region - The board (GeoJSON; see boards.js)
 * @param {Array<Object>} game.players - The game's players
 * @param {Object} game.settings - The game settings it is played by
 * @param {boolean} game.prebuilt - Whether its grid is a prebuilt board's
 * @returns {Object} The shared part of an event
 */
export function gameFacts({ region, players, settings, prebuilt }) {
  return {
    version,
    board: boardKey(region),
    boardName: region.properties.NAME,
    prebuilt,
    people: players.filter((player) => !player.isBot).length,
    botKinds: botKindCounts(players),
    settings: { ...settings }
  }
}

/**
 * Sends an event to the Worker, in the production build only.
 *
 * The stats are never worth a game's trouble. The event is put together
 * only when it will be sent, and skipped if that throws: a win is reported
 * from inside the check for one (see victory.js), which must go on whatever
 * happens here. Sending isn't waited for, and a failure is ignored.
 * `keepalive` lets it finish even if the page is closed straight after, as
 * it may be once a game is won.
 *
 * @param {Function} makeEvent - Returns the event (see the top of this file)
 */
export function sendStat(makeEvent) {
  if (!import.meta.env.PROD) return
  let event
  try {
    event = makeEvent()
  } catch (e) {
    console.warn('Could not put together a game stats event:', e)
    return
  }
  fetch(STATS_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(event),
    keepalive: true
  }).catch(() => {})
}

/**
 * Reports the game in play's events, read from its stores.
 * @returns {{reportStarted: Function, reportFinished: Function, reportSetupFailed: Function}}
 */
export function useGameStats() {
  const gameStore = useGameStore()
  const playerStore = usePlayerStore()
  const gridStore = useGridStore()

  /**
   * The facts about the game in play.
   * @param {boolean} prebuilt - Whether its board is prebuilt
   * @returns {Object} See `gameFacts`
   */
  function facts(prebuilt) {
    return gameFacts({
      region: gameStore.region,
      players: playerStore.players,
      settings: gameStore.gameSettings,
      prebuilt
    })
  }

  /** Whether the grid in play came from a prebuilt board (see the grid store's `source`) */
  function isPrebuilt() {
    return Boolean(gridStore.source?.board)
  }

  /** Reports that a new game's setup has finished and play begins */
  function reportStarted() {
    sendStat(() => ({ kind: 'started', ...facts(isPrebuilt()) }))
  }

  /**
   * Reports that the game has been won.
   * @param {number} winnerId - The winner's id
   */
  function reportFinished(winnerId) {
    sendStat(() => {
      const winner = playerStore.players.find((player) => player.id === winnerId)
      return {
        kind: 'finished',
        ...facts(isPrebuilt()),
        winner: winner.isBot ? 'bot' : 'person',
        winnerBotKind: winner.isBot ? winner.botKind : null,
        // Rounds count from 0 (see turnOrder.js), and the winning one counts
        rounds: gameStore.turn + 1,
        minutes: Math.round(gameStore.playedSeconds / 60)
      }
    })
  }

  /**
   * Reports that a new game's setup failed.
   * @param {string|null} source - The data source to blame, one of
   *   SETUP_SOURCES (see config/stats.js); null is sent as `other`
   * @param {boolean} prebuilt - Whether the board being set up was prebuilt
   */
  function reportSetupFailed(source, prebuilt) {
    sendStat(() => ({
      kind: 'setupFailed',
      ...facts(prebuilt),
      source: source ?? SETUP_SOURCES.other
    }))
  }

  return { reportStarted, reportFinished, reportSetupFailed }
}
