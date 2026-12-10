/**
 * Play clock (usePlayClock.js)
 *
 * Counts how long a game is played, for the anonymous game stats (see
 * gameStats.js), into the game store's `playedSeconds`.
 *
 * Only time the game is actually in front of someone counts: the clock runs
 * while the game's screen is up (the component using this is mounted) and
 * the browser tab is the one being looked at, and stops once the game is
 * won. A game left open in a background tab, or saved and picked up a week
 * later, counts only the time it was played.
 *
 * It ticks every PLAY_CLOCK_TICK_SECONDS and adds a whole tick each time
 * the tab is in view, so a stretch shorter than a tick may count as a tick
 * or as nothing. Close enough for a figure reported in whole minutes.
 *
 * @module composables/usePlayClock
 */

import { onMounted, onBeforeUnmount } from 'vue'
import { useGameStore } from '@/stores/game'

/** How often the clock ticks, in seconds */
export const PLAY_CLOCK_TICK_SECONDS = 15

/**
 * Runs the play clock for as long as the calling component is mounted. Call
 * it from the game screen's setup.
 */
export function usePlayClock() {
  const gameStore = useGameStore()
  let timer = null

  /** Adds a tick, if the game is being played in a tab in view */
  function tick() {
    if (document.visibilityState === 'visible' && !gameStore.isOver) {
      gameStore.addPlayTime(PLAY_CLOCK_TICK_SECONDS)
    }
  }

  onMounted(() => {
    timer = setInterval(tick, PLAY_CLOCK_TICK_SECONDS * 1000)
  })
  onBeforeUnmount(() => clearInterval(timer))
}
