/**
 * Play clock tests (usePlayClock.js)
 *
 * The clock counts only the time a game is up in a tab being looked at, and
 * stops once the game is won or its screen is taken down.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { usePlayClock, PLAY_CLOCK_TICK_SECONDS } from '@/composables/usePlayClock'
import { useGameStore } from '@/stores/game'

/** A stand-in for the game screen, running the clock */
const GameScreen = defineComponent({
  setup() {
    usePlayClock()
    return () => h('div')
  }
})

const TICK_MS = PLAY_CLOCK_TICK_SECONDS * 1000

describe('usePlayClock', () => {
  let visibility

  beforeEach(() => {
    vi.useFakeTimers()
    visibility = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('should count the time the game is up in a tab in view', () => {
    mount(GameScreen)

    vi.advanceTimersByTime(4 * TICK_MS)

    expect(useGameStore().playedSeconds).toBe(4 * PLAY_CLOCK_TICK_SECONDS)
  })

  it('should not count time in a tab out of view', () => {
    mount(GameScreen)

    vi.advanceTimersByTime(2 * TICK_MS)
    visibility = 'hidden'
    vi.advanceTimersByTime(10 * TICK_MS)
    visibility = 'visible'
    vi.advanceTimersByTime(TICK_MS)

    expect(useGameStore().playedSeconds).toBe(3 * PLAY_CLOCK_TICK_SECONDS)
  })

  it('should stop once the game is won', () => {
    mount(GameScreen)

    vi.advanceTimersByTime(TICK_MS)
    useGameStore().declareWinner(1)
    vi.advanceTimersByTime(5 * TICK_MS)

    expect(useGameStore().playedSeconds).toBe(PLAY_CLOCK_TICK_SECONDS)
  })

  it('should stop when the game screen is taken down', () => {
    const screen = mount(GameScreen)

    vi.advanceTimersByTime(TICK_MS)
    screen.unmount()
    vi.advanceTimersByTime(5 * TICK_MS)

    expect(useGameStore().playedSeconds).toBe(PLAY_CLOCK_TICK_SECONDS)
  })
})
