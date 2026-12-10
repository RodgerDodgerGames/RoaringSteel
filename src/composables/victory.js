/**
 * Victory (victory.js)
 *
 * How a game is won. As in Empire Builder, the first player to have both
 * enough cash and a network joining enough of the major cities wins, and
 * the game ends there and then (see `gameRules.victory`).
 *
 * The cities have to be joined by the player's own track, all on one
 * connected piece of it (see `majorCitiesJoined` in network.js).
 *
 * A player wins on their own turn, as the player claiming a win does in
 * Empire Builder: it is checked when they deliver, and as their turn ends,
 * which catches a win made by building the last link. Cash that comes to a
 * player on someone else's turn — a fee for running on their track — counts
 * when their own turn comes round.
 *
 * No turn ends once the game is won, so the winning turn is closed into the
 * turn history (see the history store) as the win is declared, and the game
 * is autosaved then and there, whether it was won by a delivery or as a
 * turn ended. Then the win is reported to the anonymous game stats (see
 * gameStats.js): saved first, a game picked up again from its autosave is
 * already won, and can't be won, and reported, a second time.
 *
 * @module composables/victory
 */

import { gameRules } from '@/config/game'
import { majorCitiesJoined } from '@/composables/network'
import { useGameStore } from '@/stores/game'
import { usePlayerStore } from '@/stores/players'
import { useTownsStore } from '@/stores/towns'
import { useNetworkStore } from '@/stores/network'
import { useHistoryStore } from '@/stores/history'
import { useGameStats } from '@/composables/gameStats'
import { useGamePersistence } from '@/composables/useGamePersistence'

/**
 * How many major cities a player must join to win, out of however many the
 * region has: Empire Builder's six of seven, kept as a share and rounded up.
 * @param {number} majorCityCount - How many major cities the region has
 * @returns {number} How many must be joined
 */
export function majorCitiesNeeded(majorCityCount) {
  return Math.ceil(majorCityCount * gameRules.victory.majorCityShare)
}

export function useVictory() {
  const gameStore = useGameStore()
  const playerStore = usePlayerStore()
  const townsStore = useTownsStore()
  const networkStore = useNetworkStore()
  const historyStore = useHistoryStore()
  const { reportFinished } = useGameStats()

  /**
   * How close a player is to winning: their cash against what is needed,
   * and the major cities their track joins against what is needed.
   * @param {number} playerId - The player
   * @returns {{cash: number, cashNeeded: number, citiesJoined: number,
   *   citiesNeeded: number, hasWon: boolean}} Their progress
   */
  function progress(playerId) {
    const cash = playerStore.players.find((p) => p.id === playerId)?.cash ?? 0
    const majorCities = townsStore.towns.filter((town) => town.size === 'large').length
    const citiesNeeded = majorCitiesNeeded(majorCities)
    const citiesJoined = majorCitiesJoined(networkStore.network, playerId)
    const cashNeeded = gameRules.victory.cash
    return {
      cash,
      cashNeeded,
      citiesJoined,
      citiesNeeded,
      hasWon: cash >= cashNeeded && citiesJoined >= citiesNeeded
    }
  }

  /**
   * Ends the game if a player has won, closing their winning turn into the
   * history.
   * @param {number} playerId - The player to check
   * @returns {boolean} True if they have won (now, or already)
   */
  function checkForWinner(playerId) {
    if (gameStore.winnerId !== null) return gameStore.winnerId === playerId
    if (!progress(playerId).hasWon) return false
    gameStore.declareWinner(playerId)
    historyStore.closeTurn(playerId)
    // Asked for here, at the win, not as useVictory starts: the trains
    // store uses this composable as it is set up, and the save reads the
    // trains store, which isn't ready yet then
    useGamePersistence().autoSave()
    reportFinished(playerId)
    return true
  }

  return { progress, checkForWinner }
}
